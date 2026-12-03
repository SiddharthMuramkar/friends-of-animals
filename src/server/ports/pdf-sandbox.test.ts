import { expect, it } from "vitest";
import { FakeErrorReporter } from "@/test/fakes/errors";
import { fakeSandboxProvider } from "@/test/fakes/sandbox";
import { PdfNotReadyError } from "./pdf";
import { fakeRasterPdf } from "@/test/pdf-fixtures";
import { boundedSandboxRunner } from "./sandbox-runner";
import { contractPdfJob, pdfRendererContract } from "./pdf.contract";
import {
  CERTIFICATE_CHROME,
  CERTIFICATE_HTML,
  CERTIFICATE_OUT,
  sandboxPdfRenderer,
} from "./pdf-sandbox";

function printingSandbox(output = () => fakeRasterPdf()) {
  const seen: { args: string[]; html: string }[] = [];
  const provider = fakeSandboxProvider({
    commands: {
      [CERTIFICATE_CHROME]: (args, files) => {
        seen.push({
          args,
          html: new TextDecoder().decode(files.get(CERTIFICATE_HTML)),
        });
        files.set(CERTIFICATE_OUT, output());
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    },
  });
  return { provider, seen };
}

pdfRendererContract("Sandbox adapter", () => {
  let fail = false;
  const { provider } = printingSandbox();
  const flaky = {
    ...provider,
    create: (...args: Parameters<typeof provider.create>) => {
      if (fail) {
        fail = false;
        provider.failNextStart();
      }
      return provider.create(...args);
    },
  };
  return {
    renderer: sandboxPdfRenderer({
      runner: boundedSandboxRunner(flaky),
      snapshot: async () => "snap_test",
      region: "bom1",
    }),
    failNext: () => {
      fail = true;
    },
  };
});

it("prints the self-contained certificate HTML offline in an approved region and always stops", async () => {
  const { provider, seen } = printingSandbox();
  const renderer = sandboxPdfRenderer({
    runner: boundedSandboxRunner(provider),
    snapshot: async () => "snap_test",
    region: "sin1",
  });
  const bytes = await renderer.render({
    ...contractPdfJob,
    data: { ...contractPdfJob.data, recipientName: "आशा राव" },
  });
  expect(bytes).toEqual(fakeRasterPdf());
  expect(provider.started).toEqual([
    expect.objectContaining({
      source: { snapshotId: "snap_test" },
      region: "sin1",
      network: "deny-all",
    }),
  ]);
  expect(provider.running).toBe(0);
  expect(seen[0]!.html).toContain("आशा राव");
  expect(seen[0]!.args).toContain(`file://${CERTIFICATE_HTML}`);
  expect(seen[0]!.args).toContain(`--print-to-pdf=${CERTIFICATE_OUT}`);
});

it("refuses output that is not a complete PDF", async () => {
  const { provider } = printingSandbox(() =>
    new TextEncoder().encode("%PDF-1.7\n")
  );
  const renderer = sandboxPdfRenderer({
    runner: boundedSandboxRunner(provider),
    snapshot: async () => "snap_test",
    region: "bom1",
  });
  await expect(renderer.render(contractPdfJob)).rejects.toMatchObject({
    name: "PdfRenderError",
  });
  expect(provider.running).toBe(0);
});

it("says processing isn't ready when there is no unexpired snapshot, and alerts once until one is back", async () => {
  const { provider } = printingSandbox();
  const errors = new FakeErrorReporter();
  let snapshot: string | null = null;
  const renderer = sandboxPdfRenderer({
    runner: boundedSandboxRunner(provider),
    snapshot: async () => snapshot,
    region: "sin1",
    errors,
  });
  for (let i = 0; i < 2; i++)
    await expect(renderer.render(contractPdfJob)).rejects.toBeInstanceOf(
      PdfNotReadyError
    );
  expect(provider.started).toEqual([]);
  expect(errors.reported.map((r) => r.message)).toEqual([
    "No certificate PDF snapshot",
  ]);

  snapshot = "snap_test";
  await renderer.render(contractPdfJob);
  snapshot = null;
  await expect(renderer.render(contractPdfJob)).rejects.toBeInstanceOf(
    PdfNotReadyError
  );
  expect(errors.reported).toHaveLength(2);
});
