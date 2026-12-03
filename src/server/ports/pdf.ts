import type { CertificateDocument } from "../modules/certificates/document";
export type PdfJob = {
  template: "certificate";
  version: number;
  data: CertificateDocument;
};
export interface PdfRenderer {
  render(job: PdfJob): Promise<Uint8Array>;
}
/** Whether `bytes` begin as a PDF file does ("%PDF-"). */
export function startsAsPdf(bytes: Uint8Array): boolean {
  return new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-";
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
 * The renderer is set up but can't render yet (#358): e.g. its Sandbox
 * snapshot is missing or expired. Certificates wait for it without
 * spending attempts, as they do for the site's own settings.
 */
export class PdfNotReadyError extends PdfRenderError {
  override name = "PdfNotReadyError";
}
export const unconfiguredPdfRenderer: PdfRenderer = {
  render: async () => {
    throw new PdfRenderError();
  },
};
