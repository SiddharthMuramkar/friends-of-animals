// Whether a certificate PDF can be rendered now (#358), and if not, what it
// waits for. Pure. A waiting certificate keeps its attempts: nothing about
// the certificate is wrong, the site is not ready yet.
//
// Loads under plain Node: relative imports only.

import { productionSiteOrigin } from "../../../../lib/canonical-site";

export const CERTIFICATE_WAITS = [
  "storage",
  "address",
  "signatory",
  "processing",
] as const;
export type CertificateWait = (typeof CERTIFICATE_WAITS)[number];

export type CertificateSignatory = {
  name: string;
  title: string;
  sample: boolean;
};

/** What a local run or preview prints while FOA has chosen no signatory. */
export const SAMPLE_SIGNATORY: CertificateSignatory = {
  name: "Sample signatory",
  title: "Friends of Animals",
  sample: true,
};

export type CertificateReadiness =
  | { ready: true; baseUrl: string; signatory: CertificateSignatory }
  | { ready: false; waitingFor: CertificateWait };

export function certificateReadiness(input: {
  appEnv: string;
  /** The site's address, which the verification QR code points at. */
  baseUrl: string | null | undefined;
  /** The storage prefix; null while storage isn't configured. */
  keyPrefix: string | null;
  /** The signatory in the published site facts; "" while not entered. */
  signatory: { name: string; title: string };
  /**
   * False when PDF processing isn't ready: not set up, or its snapshot is
   * missing or expired. Only the worker sees that, when it tries; staff
   * see it once a certificate has waited longer than it should.
   */
  processing?: boolean;
}): CertificateReadiness {
  if (input.keyPrefix === null) return { ready: false, waitingFor: "storage" };
  const production = input.appEnv === "production";
  const baseUrl = production
    ? productionSiteOrigin(input.baseUrl ?? "")
    : input.baseUrl || null;
  if (!baseUrl) return { ready: false, waitingFor: "address" };
  const name = input.signatory.name.trim();
  const title = input.signatory.title.trim();
  if (!(name && title) && production)
    return { ready: false, waitingFor: "signatory" };
  if (input.processing === false)
    return { ready: false, waitingFor: "processing" };
  const signatory =
    name && title ? { name, title, sample: false } : SAMPLE_SIGNATORY;
  return { ready: true, baseUrl, signatory };
}
