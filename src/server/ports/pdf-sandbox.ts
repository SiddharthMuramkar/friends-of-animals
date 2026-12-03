import { certificateHtml } from "../modules/certificates/template/certificate-html";
import { PdfRenderError, type PdfRenderer } from "./pdf";
import type { SandboxRegion, SandboxRunner } from "./sandbox-runner";

const INPUT = "/vercel/sandbox/index.html";
const OUTPUT = "/vercel/sandbox/certificate.pdf";
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

/** Run the immutable renderer with no network or object storage credentials. */
export function sandboxCertificateRenderer({
  runner,
  region,
  snapshotId,
}: {
  runner: SandboxRunner;
  region: SandboxRegion;
  snapshotId: string;
}): PdfRenderer {
  return {
    async render(job) {
      try {
        return await runner.run(
          {
            purpose: "certificate",
            source: { snapshotId },
            region,
            timeoutMs: TIMEOUT_MS,
            network: "deny-all",
          },
          async (sandbox) => {
            await sandbox.writeFiles([
              {
                path: INPUT,
                content: new TextEncoder().encode(certificateHtml(job.data)),
              },
            ]);
            const result = await sandbox.run(
              "/usr/local/bin/foa-render-certificate"
            );
            if (result.exitCode !== 0) throw new PdfRenderError();
            const stat = await sandbox.run("stat", ["-c", "%s", OUTPUT]);
            const size = Number(stat.stdout.trim());
            if (
              stat.exitCode !== 0 ||
              !Number.isSafeInteger(size) ||
              size < 5 ||
              size > MAX_PDF_BYTES
            )
              throw new PdfRenderError();
            const bytes = await sandbox.readFile(OUTPUT);
            if (
              !bytes ||
              bytes.byteLength !== size ||
              new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-" ||
              !/startxref\s+\d+\s+%%EOF\s*$/.test(
                new TextDecoder("latin1").decode(bytes.subarray(-1024))
              )
            )
              throw new PdfRenderError();
            return bytes;
          }
        );
      } catch {
        throw new PdfRenderError();
      }
    },
  };
}
