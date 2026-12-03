import { expect, it } from "vitest";
import { fakeSandboxProvider } from "@/test/fakes/sandbox";
import { fakeRasterPdf } from "@/test/pdf-fixtures";
import { boundedSandboxRunner } from "./sandbox-runner";
import { sandboxCertificateRenderer } from "./pdf-sandbox";
import type { PdfJob } from "./pdf";

const job: PdfJob = {
  template: "certificate",
  version: 1,
  data: {
    number: "FOA-C-27-9XQ4M2T7KD",
    type: "participation",
    awardPosition: null,
    awardLabel: null,
    recipientName: "आशा राव <script>alert(1)</script>",
    competition: { code: "PAWS27", name: "Friends & Nature" },
    issuedOn: { year: 2027, month: 3, day: 15 },
    verifyUrl: "https://friendsofanimals.example/verify/FOA-C-27-9XQ4M2T7KD",
    signatories: [{ name: "Sample signatory", title: "FOA", sample: true }],
  },
};

it("renders a self-contained certificate in a network-denied immutable Sandbox", async () => {
  const pdf = fakeRasterPdf();
  let html = "";
  const provider = fakeSandboxProvider({
    commands: {
      "/usr/local/bin/foa-render-certificate": (_, files) => {
        html = new TextDecoder().decode(
          files.get("/vercel/sandbox/index.html")
        );
        files.set("/vercel/sandbox/certificate.pdf", pdf);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      stat: () => ({ exitCode: 0, stdout: `${pdf.byteLength}\n`, stderr: "" }),
    },
  });
  const renderer = sandboxCertificateRenderer({
    runner: boundedSandboxRunner(provider),
    region: "sin1",
    snapshotId: "snap_fixture",
  });
  expect(await renderer.render(job)).toEqual(pdf);
  expect(provider.started).toEqual([
    expect.objectContaining({
      source: { snapshotId: "snap_fixture" },
      region: "sin1",
      network: "deny-all",
    }),
  ]);
  expect(provider.running).toBe(0);
  expect(html).toContain("आशा राव &lt;script&gt;");
  expect(html).toContain("Noto Sans Devanagari");
  expect(html).not.toMatch(/(?:src|href)=["']https?:/);
});

it("refuses oversized output and never includes renderer diagnostics in errors", async () => {
  const provider = fakeSandboxProvider({
    commands: {
      "/usr/local/bin/foa-render-certificate": () => ({
        exitCode: 0,
        stdout: "",
        stderr: "private diagnostics",
      }),
      stat: () => ({ exitCode: 0, stdout: "10485761", stderr: "" }),
    },
  });
  const renderer = sandboxCertificateRenderer({
    runner: boundedSandboxRunner(provider),
    region: "sin1",
    snapshotId: "snap_fixture",
  });
  await expect(renderer.render(job)).rejects.toMatchObject({
    name: "PdfRenderError",
    message: "PDF renderer unavailable",
  });
  expect(provider.running).toBe(0);
});
