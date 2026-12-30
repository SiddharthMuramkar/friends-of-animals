import { getTranslations, getFormatter } from "next-intl/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { SchoolWaiting } from "@/components/institutions/school-waiting";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { buttonStyles } from "@/components/site/button-link";
import { as, currentActor } from "@/server/app";
import { ArtworkFacts } from "./artwork-facts";
import {
  dispatchArtwork,
  dispatchArtworks,
  requestReturn,
  type SenderRoute,
} from "./sender-action";

export type SenderArtwork = Awaited<
  ReturnType<ReturnType<typeof as>["listMyArtworks"]>
>["artworks"][number];

function isDispatchable(work: SenderArtwork, route: SenderRoute): boolean {
  return (
    work.status === "requested" &&
    (route === "institution" || !work.institutionRegistrationId)
  );
}

function dispatchSenderKey(work: SenderArtwork): string {
  return work.institutionRegistrationId ?? work.registrationId;
}

function groupBatchDispatch(
  works: readonly SenderArtwork[],
  route: SenderRoute
): Array<{ key: string; artworks: SenderArtwork[] }> {
  const bySender = new Map<string, SenderArtwork[]>();
  for (const work of works) {
    if (!isDispatchable(work, route)) continue;
    const key = dispatchSenderKey(work);
    const group = bySender.get(key);
    if (group) group.push(work);
    else bySender.set(key, [work]);
  }
  return [...bySender.entries()]
    .filter(([, artworks]) => artworks.length >= 2)
    .map(([key, artworks]) => ({ key, artworks }));
}

export async function SenderArtworksView({
  route,
  result,
  artworks,
  Empty = Fragment,
}: {
  route: SenderRoute;
  result: string | string[] | undefined;
  artworks: readonly SenderArtwork[];
  /** Goes around the words for an empty list, which it may replace. */
  Empty?: ComponentType<{ children: ReactNode }> | undefined;
}) {
  const [t, custody, format] = await Promise.all([
    getTranslations("artwork"),
    getTranslations("artworkCustody"),
    getFormatter(),
  ]);
  const works = artworks.filter((w) =>
    route === "institution" ? w.institutionSender : w.familySender
  );
  const batchGroups = groupBatchDispatch(works, route);
  const batchedKeys = new Set(batchGroups.map((group) => group.key));
  return (
    <Section width="wide" hue="green" className="pt-10 sm:pt-14">
      <PageHeader title={t("title")} lead={t("senderLead")} />
      {result ? (
        <output className="block mt-4">
          {t(result === "ok" ? "success" : "failure")}
        </output>
      ) : null}
      {works.length === 0 ? (
        <Empty>
          <p className="mt-6">{t("empty")}</p>
        </Empty>
      ) : (
        <>
          {batchGroups.length > 0 ? (
            <div className="mt-6 space-y-4">
              {batchGroups.map((group, index) => (
                <div
                  key={group.key}
                  className="rounded-3xl border-2 border-border bg-surface p-5 text-ink"
                >
                  <h2 className="text-h4" id={`batch-dispatch-${group.key}`}>
                    {batchGroups.length === 1
                      ? t("batchDispatchTitle")
                      : t("batchDispatchTitleNumbered", { number: index + 1 })}
                  </h2>
                  <p className="mt-2">{t("batchDispatchHelp")}</p>
                  <form
                    aria-labelledby={`batch-dispatch-${group.key}`}
                    action={dispatchArtworks.bind(null, route)}
                    className="mt-4 space-y-4"
                  >
                    <fieldset className="space-y-1">
                      <legend className="font-semibold">
                        {t("batchDispatchSelect")}
                      </legend>
                      {group.artworks.map((w) => (
                        <label
                          key={w.artworkId}
                          htmlFor={`batch-artwork-${w.artworkId}`}
                          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg text-ink select-none transition-colors duration-150 active:bg-surface-muted dark:active:bg-surface-raised"
                        >
                          <input
                            id={`batch-artwork-${w.artworkId}`}
                            type="checkbox"
                            name="artworkId"
                            value={w.artworkId}
                            defaultChecked
                            className="size-5 shrink-0 accent-link"
                          />
                          <span>
                            {w.artworkCode} · {w.entryTitle} ({w.entryCode})
                          </span>
                        </label>
                      ))}
                    </fieldset>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          className="block"
                          htmlFor={`batch-courier-${group.key}`}
                        >
                          {t("courier")} ({t("required")})
                        </label>
                        <input
                          className="block w-full rounded-xl border-2 border-border-strong bg-surface p-2"
                          id={`batch-courier-${group.key}`}
                          name="courier"
                          required
                          maxLength={60}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          className="block"
                          htmlFor={`batch-tracking-${group.key}`}
                        >
                          {t("tracking")} ({t("required")})
                        </label>
                        <input
                          className="block w-full rounded-xl border-2 border-border-strong bg-surface p-2"
                          id={`batch-tracking-${group.key}`}
                          name="tracking"
                          required
                          maxLength={60}
                        />
                      </div>
                    </div>
                    <button type="submit" className={buttonStyles()}>
                      {t("batchDispatchSubmit")}
                    </button>
                  </form>
                </div>
              ))}
            </div>
          ) : null}
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {works.map((w) => (
              <li
                key={w.artworkId}
                className="rounded-3xl border-2 border-border bg-surface p-5 text-ink"
              >
                <h2 className="text-h4" id={`artwork-${w.artworkId}`}>
                  {w.artworkCode}
                </h2>
                <ArtworkFacts work={w} />
                {isDispatchable(w, route) &&
                !batchedKeys.has(dispatchSenderKey(w)) ? (
                  <form
                    aria-labelledby={`artwork-${w.artworkId}`}
                    action={dispatchArtwork.bind(null, route, w.artworkId)}
                    className="mt-5 space-y-3"
                  >
                    <label className="block" htmlFor={`courier-${w.artworkId}`}>
                      {t("courier")} ({t("required")})
                    </label>
                    <input
                      className="block w-full rounded-xl border-2 border-border-strong bg-surface p-2"
                      id={`courier-${w.artworkId}`}
                      name="courier"
                      required
                      maxLength={60}
                    />
                    <label
                      className="block"
                      htmlFor={`tracking-${w.artworkId}`}
                    >
                      {t("tracking")} ({t("required")})
                    </label>
                    <input
                      className="block w-full rounded-xl border-2 border-border-strong bg-surface p-2"
                      id={`tracking-${w.artworkId}`}
                      name="tracking"
                      required
                      maxLength={60}
                    />
                    <button type="submit" className={buttonStyles()}>
                      {t("dispatch")}
                    </button>
                  </form>
                ) : null}
                {w.returnRequested ? (
                  <p className="mt-4 font-semibold">
                    {custody("returnRequested")}
                  </p>
                ) : w.mayRequestReturn && w.returnWindow ? (
                  <form
                    aria-label={custody("requestReturn")}
                    className="mt-4 space-y-3"
                    action={requestReturn.bind(null, route, w.artworkId)}
                  >
                    <p>
                      {custody("returnWindow", {
                        date: format.dateTime(
                          w.returnWindow.closesAt,
                          "longDateTime"
                        ),
                      })}
                    </p>
                    <p>{custody("requestReturnHelp")}</p>
                    <button type="submit" className={buttonStyles()}>
                      {custody("requestReturn")}
                    </button>
                  </form>
                ) : w.returnWindow &&
                  (w.status === "retained" ||
                    w.status === "verified" ||
                    w.status === "on_exhibition") ? (
                  <p className="mt-4">
                    {custody("returnWindow", {
                      date: format.dateTime(
                        w.returnWindow.closesAt,
                        "longDateTime"
                      ),
                    })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

export async function SenderPage({
  route,
  result,
}: {
  route: SenderRoute;
  result: string | string[] | undefined;
}) {
  await connection();
  const actor = await currentActor();
  if (actor.kind !== "user") redirect("/sign-in");
  const list = await as(actor).listMyArtworks();
  return (
    <SenderArtworksView
      route={route}
      result={result}
      artworks={list.artworks}
      Empty={route === "institution" ? SchoolWaiting : undefined}
    />
  );
}
