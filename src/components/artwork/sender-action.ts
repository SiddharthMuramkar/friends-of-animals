import "server-only";
import { redirect } from "next/navigation";
import { as, currentActor, type UseCases } from "@/server/app";
import { MY_ARTWORK, INSTITUTION_ARTWORK } from "@/lib/app-routes";
import { orSecondFactor } from "@/app/(auth)/auth/_lib/refusal";

export type SenderRoute = "individual" | "institution";

type DispatchApp = Pick<UseCases, "recordArtworkDispatch">;

function routePath(route: SenderRoute) {
  return route === "individual" ? MY_ARTWORK : INSTITUTION_ARTWORK;
}

function textField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function selectedArtworkIds(form: FormData): string[] {
  return form
    .getAll("artworkId")
    .filter((v): v is string => typeof v === "string" && v.length > 0);
}

/**
 * Shared dispatch step so tests exercise FormData parsing, empty-selection
 * handling, second-factor refusal and redirect targets against real use cases.
 * Not a Server Action: only the wrappers below carry `"use server"`.
 */
export async function dispatchArtworkIds(
  route: SenderRoute,
  artworkIds: string[],
  form: FormData,
  getApp: () => Promise<DispatchApp> = async () => as(await currentActor())
): Promise<never> {
  const path = routePath(route);
  if (artworkIds.length === 0) redirect(`${path}?result=error`);
  const courierName = textField(form, "courier");
  const trackingNumber = textField(form, "tracking");
  const result = await orSecondFactor(
    async () =>
      (await getApp()).recordArtworkDispatch({
        artworkIds,
        courierName,
        trackingNumber,
      }),
    path
  );
  redirect(`${path}?result=${result.ok ? "ok" : "error"}`);
}

export async function dispatchArtwork(
  route: SenderRoute,
  artworkId: string,
  form: FormData
) {
  "use server";
  await dispatchArtworkIds(route, artworkId ? [artworkId] : [], form);
}

export async function dispatchArtworks(route: SenderRoute, form: FormData) {
  "use server";
  await dispatchArtworkIds(route, selectedArtworkIds(form), form);
}

export async function requestReturn(route: SenderRoute, artworkId: string) {
  "use server";
  const path = routePath(route);
  const result = await orSecondFactor(
    async () => as(await currentActor()).requestArtworkReturn({ artworkId }),
    path
  );
  redirect(`${path}?result=${result.ok ? "ok" : "error"}`);
}
