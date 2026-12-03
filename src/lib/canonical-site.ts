/** The origin we can use for production sign-in and durable certificate URLs. */
export function productionSiteOrigin(
  baseUrl: string | undefined
): string | null {
  const url = URL.parse(baseUrl ?? "");
  if (!url || url.protocol !== "https:") return null;
  const { hostname } = url;
  if (
    !/\.[a-z][a-z\d-]*$/.test(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname === "vercel.app" ||
    hostname.endsWith(".vercel.app") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    return null;
  return url.origin;
}
