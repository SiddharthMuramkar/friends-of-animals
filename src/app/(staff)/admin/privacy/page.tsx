import { Search } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { TextField } from "@/components/form";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Callout } from "@/components/site/callout";
import { Disclosure } from "@/components/site/disclosure";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { PhoneDisclosure } from "@/components/site/phone-disclosure";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { TableScroller } from "@/components/site/table-scroller";
import { messages } from "@/i18n/messages";
import { ADMIN_PRIVACY, APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { as, currentActor } from "@/server/app";
import {
  LEGAL_HOLD_REASON_MAX,
  LEGAL_HOLD_SUBJECT_TYPES,
} from "@/server/db/schema/privacy";
import type {
  InventoryView,
  LegalHoldPage,
  RetentionPolicyView,
} from "@/server/modules/privacy";
import { legalHoldCursor } from "@/server/modules/privacy/hold-input";

import { AdminDenied } from "../_components/admin-denied";
import { adminCall } from "../_lib/boundary";
import { PlaceHoldForm, ReleaseHoldForm } from "./_components/hold-forms";
import { groupInventoryTables, privacyHref } from "./_lib/inventory-groups";

// The data inventory, retention and legal holds: whether the daily
// sweep deletes or only counts, each retention policy with the period that
// applies now, the holds in force, and every column of personal data with
// why FOA holds it. Staff admins and super admins read it; only a super
// admin places or releases a hold.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminPrivacy.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

export default async function Page({
  searchParams,
}: PageProps<"/admin/privacy">) {
  const t = await getTranslations("adminPrivacy");
  return (
    <Section hue="blue" tone="tint" width="prose" className="pt-10 sm:pt-14">
      <PageHeader tile="blue" title={t("title")} lead={t("lead")} />
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{t("loading")}</p>}
      >
        <Privacy searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";

const LINK =
  "inline-flex min-h-6 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3 pointer-coarse:min-h-11";

async function Privacy({
  searchParams,
}: Pick<PageProps<"/admin/privacy">, "searchParams">) {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const { holds: rawCursor, q: rawQuery } = await searchParams;
  const cursor =
    typeof rawCursor === "string" && legalHoldCursor(rawCursor)
      ? rawCursor
      : undefined;
  const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
  const app = as(actor);
  const result = await adminCall(
    () => Promise.all([app.getInventory(), app.listLegalHolds(cursor)]),
    ADMIN_PRIVACY
  );
  if (!result.ok) return <AdminDenied />;
  const t = await getTranslations("adminPrivacy.status");
  const [inventory, holdPage] = result.value;
  return (
    <div className="mt-8 flex min-w-0 flex-col gap-10 sm:gap-12">
      <Callout
        tone={inventory.enforced ? "info" : "warning"}
        title={t(inventory.enforced ? "enforcedTitle" : "countingTitle")}
      >
        <p>{t(inventory.enforced ? "enforced" : "counting")}</p>
        {inventory.canManageRetention ? (
          <p className="mt-2">
            <SiteLink href={APP_ROUTES.adminSettings} className={LINK}>
              {t("settingsLink")}
            </SiteLink>
          </p>
        ) : null}
      </Callout>
      <Policies policies={inventory.policies} />
      <WorkOSProcessor hours={inventory.workosUnusedHours} />
      <Holds
        page={holdPage}
        hasCursor={cursor !== undefined}
        query={query}
        canManage={inventory.canManageRetention}
      />
      <Inventory
        entries={inventory.entries}
        query={query}
        holdsCursor={cursor}
      />
    </div>
  );
}

async function WorkOSProcessor({ hours }: { hours: number }) {
  const t = await getTranslations("adminPrivacy.workos");
  return (
    <section className="min-w-0">
      <SectionHeading id="privacy-workos" title={t("title")} />
      <dl className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="font-semibold">{t("locationLabel")}</dt>
          <dd className="wrap-anywhere">{t("location")}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold">{t("dataLabel")}</dt>
          <dd className="wrap-anywhere">{t("data")}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold">{t("purposeLabel")}</dt>
          <dd className="wrap-anywhere">{t("purpose")}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold">{t("retentionLabel")}</dt>
          <dd className="wrap-anywhere">{t("retention", { hours })}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold">{t("basisLabel")}</dt>
          <dd className="wrap-anywhere">{t("basis")}</dd>
        </div>
      </dl>
    </section>
  );
}

type PolicyMessageKey = keyof typeof messages.adminPrivacy.policies.items;
type PolicyTranslations = Awaited<
  ReturnType<typeof getTranslations<"adminPrivacy.policies.items">>
>;

function policyRule(
  t: PolicyTranslations,
  policy: RetentionPolicyView
): string {
  return t(`${policy.key as PolicyMessageKey}.rule`, {
    days: policy.kind === "timed" ? policy.days : 0,
    months: policy.kind === "calendar" ? policy.months : 0,
  });
}

async function Policies({ policies }: { policies: RetentionPolicyView[] }) {
  const [t, items] = await Promise.all([
    getTranslations("adminPrivacy.policies"),
    getTranslations("adminPrivacy.policies.items"),
  ]);
  return (
    <section aria-labelledby="privacy-policies" className="min-w-0">
      <SectionHeading
        id="privacy-policies"
        title={t("title")}
        lead={t("lead")}
      />
      <PhoneDisclosure
        className="mt-6 min-w-0 max-lg:rounded-3xl max-lg:border-2 max-lg:border-border max-lg:bg-surface"
        panelClassName="max-lg:px-[min(1.25rem,8%)] max-lg:pt-1 max-lg:pb-5"
        summary={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span>{t("toggle")}</span>
            <span className="text-ink-muted">
              {t("count", { count: policies.length })}
            </span>
          </span>
        }
      >
        <TableScroller
          captionId="privacy-policies-caption"
          className="mt-2 lg:mt-0"
        >
          <table className="w-full text-left">
            <caption id="privacy-policies-caption" className="sr-only">
              {t("caption")}
            </caption>
            <thead className="bg-surface-muted text-sm">
              <tr>
                <th scope="col" className="px-3 py-3 sm:px-5">
                  {t("policy")}
                </th>
                <th scope="col" className="px-3 py-3 sm:px-5">
                  {t("rule")}
                </th>
                <th scope="col" className="px-3 py-3 sm:px-5">
                  {t("enforcedBy")}
                </th>
              </tr>
            </thead>
            <tbody>
              {policies.map((policy) => (
                <tr key={policy.key} className="border-t-2 border-border">
                  <th
                    scope="row"
                    className="px-3 py-3 align-top font-semibold text-ink wrap-anywhere sm:px-5 sm:py-4"
                  >
                    {items(`${policy.key as PolicyMessageKey}.name`)}
                  </th>
                  <td className="px-3 py-3 align-top text-ink wrap-anywhere sm:px-5 sm:py-4">
                    <p>{policyRule(items, policy)}</p>
                    {policy.kind === "timed" && policy.hasFloor ? (
                      <p className="mt-1 text-ink-muted">{t("floor")}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 align-top text-ink wrap-anywhere sm:px-5 sm:py-4">
                    {t(policy.kind === "lifecycle" ? "lifecycle" : "daily")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroller>
      </PhoneDisclosure>
    </section>
  );
}

async function Holds({
  page: { holds, nextCursor },
  hasCursor,
  query,
  canManage,
}: {
  page: LegalHoldPage;
  hasCursor: boolean;
  query: string;
  canManage: boolean;
}) {
  const [t, format, words] = await Promise.all([
    getTranslations("adminPrivacy.holds"),
    getFormatter(),
    getTranslations("common.callout"),
  ]);
  const labels = {
    place: t("form.place"),
    placing: t("form.placing"),
    release: t("form.release"),
    releasing: t("form.releasing"),
    done: words("success"),
    problem: words("danger"),
  };
  return (
    <section aria-labelledby="privacy-holds" className="min-w-0">
      <SectionHeading id="privacy-holds" title={t("title")} lead={t("lead")} />
      {holds.length === 0 ? (
        <p className="mt-6 text-ink">{t("none")}</p>
      ) : (
        <ul className="mt-6 flex min-w-0 flex-col gap-4">
          {holds.map((hold) => {
            const date = format.dateTime(hold.placedAt, "long");
            const labelId = `hold-subject-${hold.id}`;
            return (
              <li key={hold.id} className={cn(CARD, "min-w-0")}>
                <p
                  id={labelId}
                  className="font-semibold text-ink wrap-anywhere"
                >
                  {t("subject", { type: hold.subjectType, id: hold.subjectId })}
                </p>
                <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr] [&_dt]:font-semibold [&_dt]:text-ink">
                  <dt>{t("reason")}</dt>
                  <dd className="text-ink wrap-anywhere">{hold.reason}</dd>
                  <dt>{t("placed")}</dt>
                  <dd className="text-ink wrap-anywhere">
                    {hold.placedBy
                      ? t("placedBy", { date, name: hold.placedBy.name })
                      : t("placedOn", { date })}
                  </dd>
                </dl>
                {canManage ? (
                  <ReleaseHoldForm
                    holdId={hold.id}
                    labelId={labelId}
                    labels={labels}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {hasCursor || nextCursor ? (
        <nav aria-label={t("pages")} className="mt-6 flex flex-wrap gap-4">
          {hasCursor ? (
            <SiteLink
              href={privacyHref({
                q: query || undefined,
                hash: "privacy-holds",
              })}
              className={LINK}
            >
              {t("firstPage")}
            </SiteLink>
          ) : null}
          {nextCursor ? (
            <SiteLink
              href={privacyHref({
                holds: nextCursor,
                q: query || undefined,
                hash: "privacy-holds",
              })}
              className={LINK}
            >
              {t("nextPage")}
            </SiteLink>
          ) : null}
        </nav>
      ) : null}
      {canManage ? (
        <div className={cn(CARD, "mt-6 min-w-0")}>
          <PlaceHoldForm
            labels={{
              ...labels,
              title: t("form.title"),
              type: t("form.type"),
              chooseType: t("form.chooseType"),
              id: t("form.id"),
              idHint: t("form.idHint"),
              reason: t("reason"),
              reasonHint: t("form.reasonHint"),
            }}
            types={LEGAL_HOLD_SUBJECT_TYPES.map((value) => ({
              value,
              label: t(`form.types.${value}`),
            }))}
            maxReasonLength={LEGAL_HOLD_REASON_MAX}
          />
        </div>
      ) : null}
    </section>
  );
}

async function Inventory({
  entries,
  query,
  holdsCursor,
}: Pick<InventoryView, "entries"> & {
  query: string;
  holdsCursor?: string;
}) {
  const [t, purposes, subjectKinds, periods, groupNames] = await Promise.all([
    getTranslations("adminPrivacy.inventory"),
    getTranslations("adminPrivacy.inventory.purposes"),
    getTranslations("adminPrivacy.inventory.subjectKinds"),
    getTranslations("adminPrivacy.inventory.periods"),
    getTranslations("adminPrivacy.inventory.groups"),
  ]);
  const isSearching = query.length > 0;
  const { groups, totalTables, matchedTables } = groupInventoryTables(entries, {
    query,
    describeEntry: (entry) =>
      purposes(
        `${entry.table}.${entry.column}` as Parameters<typeof purposes>[0]
      ),
    describeGroup: (key) => groupNames(key),
  });
  const clearHref = privacyHref({
    holds: holdsCursor,
    hash: "privacy-inventory",
  });
  return (
    <section aria-labelledby="privacy-inventory" className="min-w-0">
      <SectionHeading
        id="privacy-inventory"
        title={t("title")}
        lead={t("lead")}
      />
      {/* Block: before Safari 17 <search> is an unknown, inline element. */}
      <search
        aria-label={t("search.region")}
        className={cn("mt-6 block min-w-0", !isSearching && "lg:hidden")}
      >
        <form
          key={query}
          method="get"
          action={`${ADMIN_PRIVACY}#privacy-inventory`}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          {holdsCursor ? (
            <input type="hidden" name="holds" value={holdsCursor} />
          ) : null}
          <TextField
            id="inventory-search"
            name="q"
            type="search"
            defaultValue={query}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            label={t("search.label")}
            placeholder={t("search.placeholder")}
            className="min-w-0 flex-1"
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={buttonStyles({ variant: "secondary" })}
            >
              <Search aria-hidden="true" />
              {t("search.submit")}
            </button>
            {isSearching ? (
              <ButtonLink href={clearHref} variant="quiet">
                {t("search.clear")}
              </ButtonLink>
            ) : null}
          </div>
        </form>
      </search>
      {isSearching ? (
        <output className="mt-4 block text-ink-muted">
          {matchedTables === 0
            ? t("search.empty", { query })
            : t("search.results", {
                matched: matchedTables,
                total: totalTables,
                query,
              })}
        </output>
      ) : null}
      {groups.length > 0 ? (
        <ul key={query} className="mt-6 flex min-w-0 flex-col gap-3">
          {groups.map((group) => (
            <li key={group.key} className="min-w-0">
              <PhoneDisclosure
                defaultOpen={isSearching}
                className="min-w-0 max-lg:rounded-3xl max-lg:border-2 max-lg:border-border max-lg:bg-surface"
                panelClassName="max-lg:px-[min(1.25rem,8%)] max-lg:pt-1 max-lg:pb-5"
                summary={
                  <span className="flex flex-wrap items-baseline gap-x-3">
                    <span className="wrap-anywhere">
                      {groupNames(group.key)}
                    </span>
                    <span className="text-ink-muted">
                      {t("tables", { count: group.tables.length })}
                    </span>
                  </span>
                }
              >
                <ul className="mt-2 flex min-w-0 flex-col gap-3 lg:mt-0">
                  {group.tables.map(({ table, entries: tableEntries }) => (
                    <li key={table} className="min-w-0">
                      <Disclosure
                        className="min-w-0 max-lg:rounded-2xl"
                        summary={
                          <span className="flex flex-wrap items-baseline gap-x-3">
                            <code className="font-mono text-ink wrap-anywhere">
                              {table}
                            </code>
                            <span className="text-ink-muted">
                              {t("columns", { count: tableEntries.length })}
                            </span>
                          </span>
                        }
                      >
                        <ul className="flex flex-col gap-5">
                          {tableEntries.map((entry) => (
                            <li key={entry.column} className="min-w-0">
                              <p>
                                <code className="font-mono font-semibold text-ink wrap-anywhere">
                                  {entry.column}
                                </code>
                              </p>
                              <dl className="mt-2 grid gap-x-6 gap-y-2 text-ink sm:grid-cols-[auto_1fr] [&_dt]:font-semibold">
                                <dt>{t("purpose")}</dt>
                                <dd className="wrap-anywhere">
                                  {purposes(
                                    `${table}.${entry.column}` as Parameters<
                                      typeof purposes
                                    >[0]
                                  )}
                                </dd>
                                <dt>{t("kind")}</dt>
                                <dd>{t(`categories.${entry.category}`)}</dd>
                                <dt>{t("subject")}</dt>
                                <dd className="wrap-anywhere">
                                  {t("subjectPath", {
                                    kind: subjectKinds(
                                      entry.subject.kind as Parameters<
                                        typeof subjectKinds
                                      >[0]
                                    ),
                                    via: entry.subject.via,
                                  })}
                                </dd>
                                <dt>{t("kept")}</dt>
                                <dd className="wrap-anywhere">
                                  {periods(
                                    entry.retentionMessage.key,
                                    entry.retentionMessage.values
                                  )}
                                </dd>
                              </dl>
                            </li>
                          ))}
                        </ul>
                      </Disclosure>
                    </li>
                  ))}
                </ul>
              </PhoneDisclosure>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
