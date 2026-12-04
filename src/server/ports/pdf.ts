import type { CertificateDocument } from "../modules/certificates/document";
export type PdfJob = {
  template: "certificate";
  version: number;
  data: CertificateDocument;
};
export interface PdfRenderer {
  render(job: PdfJob): Promise<Uint8Array>;
}
export class PdfRenderError extends Error {
  override name = "PdfRenderError";
  constructor(readonly status?: number) {
    super(
      status
        ? `PDF renderer returned HTTP ${status}`
        : "PDF renderer unavailable"
    );
  }
}
/**
 * The renderer is set up but can't start (#358): its Sandbox snapshot is
 * missing or expired. Certificates wait for it without spending render
 * attempts, as they do for the site's own settings.
 */
export class PdfNotReadyError extends Error {
  override name = "PdfNotReadyError";
  constructor() {
    super("PDF renderer is not ready");
  }
}
export const unconfiguredPdfRenderer: PdfRenderer = {
  render: async () => {
    throw new PdfRenderError();
  },
};
