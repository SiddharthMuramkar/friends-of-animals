// The origin of a Cloudflare R2 account's S3 API: where the storage adapter
// (src/server/ports/storage-r2.ts) sends requests, and where browsers PUT
// uploads and fetch files through presigned URLs, so the CSP allows it
// (./csp-sources.ts). Plain Node, no `@/` imports: next.config.ts loads it.

const ACCOUNT_ID = /^[0-9a-f]{32}$/;

export const R2_JURISDICTIONS = ["eu", "us", "fedramp"] as const;

/** The S3 origin for a default or jurisdiction-restricted R2 bucket. */
export function r2Origin(
  accountId: string,
  jurisdiction?: string
): string | null {
  if (!ACCOUNT_ID.test(accountId)) return null;
  if (jurisdiction === undefined || jurisdiction === "") {
    return `https://${accountId}.r2.cloudflarestorage.com`;
  }
  if (!R2_JURISDICTIONS.some((allowed) => allowed === jurisdiction))
    return null;
  return `https://${accountId}.${jurisdiction}.r2.cloudflarestorage.com`;
}
