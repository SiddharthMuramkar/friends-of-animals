// The cache tag on a purpose's current consent document. The cached read
// (./cached.ts) tags under it; a publish's Server Action passes it to
// `updateTag`, whether the screen or the CMS published.
//
// Loads under plain Node: no imports.

export function consentDocumentTag(purpose: string): string {
  return `consent-document:${purpose}`;
}
