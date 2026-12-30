// What every API that reads the session cookie checks about a request.

export function isJsonContentType(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return type.split(";")[0]?.trim().toLowerCase() === "application/json";
}

/**
 * Whether a state-changing request comes from a page of this site. Browsers
 * send Origin with every one of these.
 */
export function isAllowedOrigin(
  request: Request,
  expectedOrigin: string
): boolean {
  const expected = URL.parse(expectedOrigin);
  if (!expected || expected.origin === "null") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const parsed = URL.parse(origin);
  if (
    !parsed ||
    parsed.origin === "null" ||
    origin !== parsed.origin ||
    parsed.origin !== expected.origin
  ) {
    return false;
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite.trim().toLowerCase() !== "same-origin") {
    return false;
  }
  return true;
}

/**
 * The same for a read. Browsers leave Origin out of a same-origin GET, so
 * only a request that says it comes from elsewhere is refused.
 */
export function isAllowedRead(
  request: Request,
  expectedOrigin: string
): boolean {
  if (request.headers.has("origin")) {
    return isAllowedOrigin(request, expectedOrigin);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite.trim().toLowerCase() === "same-origin";
}

export const NEVER_CACHED = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
};
