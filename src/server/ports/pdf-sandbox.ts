// Certificate PDFs in a throwaway Vercel Sandbox (#358), through the shared
// runner (./sandbox-runner.ts): no network, no credentials, approved region
// only, always stopped. The Sandbox starts from FOA's certificate snapshot
// (scripts/certificate-pdf-snapshot.ts: headless Chromium and the Noto
// Sans and Noto Sans Devanagari fonts). The job writes the same
// self-contained HTML the local Gotenberg renderer posts, prints it with
// Chromium and reads the PDF back.
//
// Loads under plain Node (the worker): relative imports only.

import { certificateHtml } from "../modules/certificates/template/certificate-html";
import type { ErrorReporter } from "./errors";
import {
  PdfNotReadyError,
  PdfRenderError,
  startsAsPdf,
  type PdfRenderer,
} from "./pdf";
import type { SandboxRegion, SandboxRunner } from "./sandbox-runner";

/** The Sandbox whose newest snapshot certificates start from. */
export const CERTIFICATE_PDF_SANDBOX = "foa-certificate-pdf";

/** Where the snapshot keeps Chromium; the job's input and output files. */
export const CERTIFICATE_CHROME = "/opt/foa-pdf/chrome";
export const CERTIFICATE_HTML = "/tmp/foa-pdf/index.html";
export const CERTIFICATE_OUT = "/tmp/foa-pdf/certificate.pdf";
const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** The Chromium flags: print one file, offline, with the page's own size. */
export const CHROME_ARGS = [
  "--headless",
  "--no-sandbox",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--no-first-run",
  "--no-pdf-header-footer",
  `--print-to-pdf=${CERTIFICATE_OUT}`,
  `file://${CERTIFICATE_HTML}`,
];

function completePdf(bytes: Uint8Array | null): bytes is Uint8Array {
  if (!bytes || bytes.length > MAX_PDF_BYTES) return false;
  const tail = new TextDecoder("latin1").decode(bytes.subarray(-1024));
  return (
    startsAsPdf(bytes) &&
    /startxref\s+\d+\s+%%EOF\s*$/.test(tail)
  );
}

export function sandboxPdfRenderer({
  runner,
  snapshot,
  region,
  timeoutMs = 120_000,
  errors,
}: {
  runner: SandboxRunner;
  /** The newest certificate snapshot, or null when none is built. */
  snapshot: () => Promise<string | null>;
  region: SandboxRegion;
  timeoutMs?: number;
  /** Told once when the snapshot is missing or expired (#358). */
  errors?: ErrorReporter;
}): PdfRenderer {
  let alerted = false;
  return {
    async render(job) {
      const html = new TextEncoder().encode(certificateHtml(job.data));
      let snapshotId: string | null;
      try {
        snapshotId = await snapshot();
      } catch {
        throw new PdfRenderError();
      }
      if (!snapshotId) {
        // Processing isn't ready: certificates wait without spending
        // attempts. One alert until a snapshot is back, not one a render.
        if (!alerted)
          errors?.report(new Error("No certificate PDF snapshot"), {
            where: "certificates.snapshot",
          });
        alerted = true;
        throw new PdfNotReadyError();
      }
      alerted = false;
      try {
        const bytes = await runner.run(
          {
            purpose: "certificate",
            source: { snapshotId },
            region,
            timeoutMs,
          },
          async (sandbox) => {
            await sandbox.writeFiles([
              { path: CERTIFICATE_HTML, content: html },
            ]);
            const printed = await sandbox.run(CERTIFICATE_CHROME, CHROME_ARGS);
            if (printed.exitCode !== 0) return null;
            return sandbox.readFile(CERTIFICATE_OUT);
          }
        );
        if (!completePdf(bytes)) throw new PdfRenderError();
        return bytes;
      } catch {
        throw new PdfRenderError();
      }
    },
  };
}
