import type { CertificateWait } from "@/server/modules/certificates/domain/readiness";

/**
 * The `certificates.waiting.*` messages that explain why a competition's
 * certificate PDFs are not ready yet (#358): every reason the website can
 * see, or, when it sees none, that they are being made.
 */
export function waitingMessages({
  pending,
  waits,
}: {
  pending: boolean;
  waits: readonly CertificateWait[];
}): (CertificateWait | "generating")[] {
  if (!pending) return [];
  return waits.length ? [...waits] : ["generating"];
}
