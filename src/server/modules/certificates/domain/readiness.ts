// Whether a Certificate PDF can be rendered now (#358), and if not, every
// reason it waits. Pure. The renderer and the staff page both ask it, so
// they can never disagree. A waiting Certificate keeps its render attempts:
// nothing about the Certificate is wrong, the site is not ready yet.
//
// Each part passes only what it can know. The media consumer knows its own
// storage and PDF renderer adapters; the staff page sees configuration
// presence and whether the last attempt reported a missing snapshot.

import { productionSiteOrigin } from "../../../../lib/canonical-site";

/** How long a waiting render sleeps before it checks again: 6 hours. */
export const READINESS_RETRY_MS = 6 * 60 * 60 * 1000;
export const PDF_SNAPSHOT_UNAVAILABLE = "Certificate PDF renderer is not ready";

/** In the order the renderer checks them. */
export const CERTIFICATE_WAITS = [
  "address",
  "storage",
  "renderer",
  "signatory",
  "snapshot",
] as const;
export type CertificateWait = (typeof CERTIFICATE_WAITS)[number];

export type CertificateReadinessFacts = {
  appEnv: string;
  /** The site's address, which the verification QR code points at. */
  baseUrl: string | null | undefined;
  /** Whether certificate storage is set up; absent when not known here. */
  storage?: boolean | undefined;
  /** Whether a PDF renderer is set up; absent when not known here. */
  renderer?: boolean | undefined;
  /** Whether the last render could load its configured snapshot. */
  snapshot?: boolean | undefined;
  /** The published Certificate signatory, if both name and title are set. */
  signatory: { name: string; title: string } | undefined;
};

export type CertificateReadiness =
  | { ready: true; baseUrl: string }
  | { ready: false; waits: [CertificateWait, ...CertificateWait[]] };

export function certificateReadiness(
  facts: CertificateReadinessFacts
): CertificateReadiness {
  const production = facts.appEnv === "production";
  const { baseUrl } = facts;
  const waits: CertificateWait[] = [];
  if (!baseUrl || (production && !productionSiteOrigin(baseUrl)))
    waits.push("address");
  if (facts.storage === false) waits.push("storage");
  if (facts.renderer === false) waits.push("renderer");
  if (production && !facts.signatory) waits.push("signatory");
  if (facts.snapshot === false) waits.push("snapshot");
  const [first, ...rest] = waits;
  if (!first && baseUrl) return { ready: true, baseUrl };
  return { ready: false, waits: [first ?? "address", ...rest] };
}
