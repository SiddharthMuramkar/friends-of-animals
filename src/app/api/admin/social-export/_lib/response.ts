import type { UseCases } from "@/server/app";
import { DomainError } from "@/server/errors";
import { formatPublicCredit } from "@/server/modules/consent/domain/public-credit";
import { StorageNotConfiguredError } from "@/server/ports/storage";

export type SocialExportDownloadResult = Awaited<
  ReturnType<UseCases["getSocialExportDownload"]>
>;

const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function socialExportResponse({
  id,
  kind,
  resolve,
  creditLine,
}: {
  id: string;
  kind: string;
  resolve: () => Promise<SocialExportDownloadResult>;
  creditLine: (name: string) => Promise<string>;
}): Promise<Response> {
  try {
    if (kind !== "image" && kind !== "caption") {
      return new Response(null, { status: 404, headers: HEADERS });
    }
    const result = await resolve();
    if (!result.ok) {
      return new Response(null, {
        status: result.error === "stamp_pending" ? 409 : 404,
        headers: HEADERS,
      });
    }
    if (kind === "image") {
      return new Response(null, {
        status: 302,
        headers: { ...HEADERS, Location: result.url },
      });
    }
    const name = formatPublicCredit(result.credit);
    return new Response(`${result.caption}\n\n${await creditLine(name)}\n`, {
      headers: {
        ...HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="foa-social-${id}.txt"`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError) {
      return new Response(null, { status: 403, headers: HEADERS });
    }
    if (error instanceof StorageNotConfiguredError) {
      return new Response(null, { status: 503, headers: HEADERS });
    }
    throw error;
  }
}
