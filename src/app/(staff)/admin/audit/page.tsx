import { ChevronDown, Search } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { orSecondFactor } from "@/app/(auth)/auth/_lib/refusal";
import { FormAlert, TextField } from "@/components/form";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Disclosure } from "@/components/site/disclosure";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import type { Grant } from "@/server/access";
import { as, currentActor } from "@/server/app";
import type { AuditEntryView, SearchAuditLogResult } from "@/server/audit";

import { AdminDenied } from "../_components/admin-denied";
import { grantLabel } from "../_lib/grant-label";
import { isRefusal } from "../_lib/refusal";
import { describeChange } from "./_lib/change";
import {
  auditHref,
  fieldsAtFault,
  readAuditFilters,
  searchInput,
  type AuditField,
  type AuditFilters,
} from "./_lib/filters";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminAudit.meta");
  return {
    title: t("title"),
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

type SearchParams = PageProps<"/admin/audit">["searchParams"];

export default async function Page({
  searchParams,
}: PageProps<"/admin/audit">) {
  const [t, admin] = await Promise.all([
    getTranslations("adminAudit"),
    getTranslations("admin"),
  ]);
  return (
    <Section hue="blue" tone="tint" width="prose" className="pt-6 sm:pt-14">
      <PageHeader
        eyebrow={t("eyebrow")}
        tile="blue"
        title={t("title")}
        lead={t("lead")}
      />
      {/* The actor is read per request, so it streams in behind this
          boundary while the heading above is prerendered. */}
      <Suspense
        fallback={<p className="mt-8 text-ink-muted">{admin("loading")}</p>}
      >
        <Audit searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

const ENTRY_CARD =
  "min-w-0 rounded-2xl border-2 border-border bg-surface p-3.5 shadow-warm sm:rounded-3xl sm:p-5";

const LINK =
  "inline-flex min-h-6 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:opacity-80 pointer-coarse:min-h-11";

/** The page of entries; undefined when the policy refuses. */
async function search(
  filters: AuditFilters
): Promise<SearchAuditLogResult | undefined> {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  try {
    return await orSecondFactor(
      () => as(actor).searchAuditLog(searchInput(filters)),
      auditHref(filters)
    );
  } catch (error) {
    if (isRefusal(error)) return undefined;
    throw error;
  }
}

async function Audit({ searchParams }: { searchParams: SearchParams }) {
  const filters = readAuditFilters(await searchParams);
  const result = await search(filters);
  if (!result) return <AdminDenied />;
  const [t, common] = await Promise.all([
    getTranslations("adminAudit"),
    getTranslations("common.callout"),
  ]);
  const fault = result.ok
    ? { fields: [], badPage: false }
    : fieldsAtFault(result.fields);
  const filtered = Boolean(
    filters.person || filters.entityType || filters.action
  );

  return (
    <div className="mt-6 flex min-w-0 flex-col gap-6 sm:mt-8 sm:gap-10">
      <AuditSearch
        filters={filters}
        faults={fault.fields}
        filtered={filtered}
      />

      {result.ok ? null : (
        <FormAlert tone="danger" label={common("danger")}>
          <p>{t(fault.badPage ? "alerts.badPage" : "alerts.invalid")}</p>
          {fault.badPage ? (
            <p className="mt-2">
              <SiteLink
                href={auditHref({
                  ...filters,
                  cursor: undefined,
                  limit: undefined,
                })}
                className={LINK}
              >
                {t("newest")}
              </SiteLink>
            </p>
          ) : null}
        </FormAlert>
      )}

      {result.ok ? (
        <section aria-labelledby="audit-entries" className="min-w-0">
          <SectionHeading id="audit-entries" title={t("results")} />
          {result.entries.length === 0 ? (
            <p className="mt-4 text-ink">
              {t(filtered || filters.cursor ? "none" : "noneYet")}
            </p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3 sm:mt-4 sm:gap-4">
              {result.entries.map((entry) => (
                <Entry key={entry.id} entry={entry} />
              ))}
            </ol>
          )}
          <Pages filters={filters} nextCursor={result.nextCursor} />
        </section>
      ) : null}
    </div>
  );
}

async function AuditSearch({
  filters,
  faults,
  filtered,
}: {
  filters: AuditFilters;
  faults: AuditField[];
  filtered: boolean;
}) {
  const t = await getTranslations("adminAudit");
  const error = (field: AuditField) =>
    faults.includes(field) ? t(`errors.${field}`) : undefined;
  const open = filtered || faults.length > 0;
  return (
    // Block: before Safari 17 <search> is an unknown, inline element.
    <search aria-labelledby="audit-search" className="block min-w-0">
      <Disclosure
        open={open}
        className="min-w-0 shadow-warm"
        summary={
          <span
            id="audit-search"
            className="inline-flex items-center gap-2 text-lead font-bold text-ink"
          >
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-ink-muted"
            />
            <span>{t("filters.title")}</span>
          </span>
        }
      >
        {/* A plain GET form: a new search starts from the newest entries. */}
        <form
          action={APP_ROUTES.adminAudit}
          className="mt-2 flex flex-col gap-4"
        >
          <TextField
            id="audit-person"
            name="person"
            autoComplete="off"
            spellCheck={false}
            maxLength={36}
            defaultValue={filters.person}
            label={t("filters.person")}
            hint={t("filters.personHint")}
            error={error("person")}
            className="[&_input]:font-mono"
          />
          <TextField
            id="audit-entity-type"
            name="entityType"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            defaultValue={filters.entityType}
            label={t("filters.entityType")}
            hint={t("filters.entityTypeHint")}
            error={error("entityType")}
          />
          <TextField
            id="audit-action"
            name="action"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            defaultValue={filters.action}
            label={t("filters.action")}
            hint={t("filters.actionHint")}
            error={error("action")}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonStyles()}>
              <Search aria-hidden="true" />
              {t("filters.submit")}
            </button>
            {filtered ? (
              <ButtonLink href={APP_ROUTES.adminAudit} variant="quiet">
                {t("filters.clear")}
              </ButtonLink>
            ) : null}
          </div>
        </form>
      </Disclosure>
    </search>
  );
}

async function Entry({ entry }: { entry: AuditEntryView }) {
  const [t, admin, format] = await Promise.all([
    getTranslations("adminAudit.entry"),
    getTranslations("admin"),
    getFormatter(),
  ]);
  const { actor, entity } = entry;
  const change = describeChange(entry.before, entry.after);

  let who: string;
  if (actor.kind === "system") {
    who = t("system", { process: actor.process ?? "other" });
  } else if (actor.kind === "visitor") {
    who = t("visitor");
  } else {
    const name = actor.name ?? t("deletedAccount");
    who = actor.role
      ? t("actorAs", { name, role: admin(`roles.${actor.role}`) })
      : name;
  }

  const grants = (list: Grant[]) =>
    list.length === 0 ? (
      <p>{t("noRoles")}</p>
    ) : (
      <ul className="list-disc ps-5">
        {list.map((grant) => {
          const label = grantLabel(admin, grant);
          return <li key={label}>{label}</li>;
        })}
      </ul>
    );
  const json = (text: string | null) =>
    text === null ? (
      <p>{t("nothing")}</p>
    ) : (
      // Wraps and scrolls on its own: a long value never widens the page.
      <pre className="max-w-full overflow-x-auto rounded-xl bg-surface-muted p-2.5 font-mono text-xs whitespace-pre-wrap wrap-anywhere text-ink sm:p-3 sm:text-sm">
        {text}
      </pre>
    );

  return (
    <li className={ENTRY_CARD}>
      <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <code className="min-w-0 font-mono text-sm font-semibold text-ink wrap-anywhere sm:text-body">
          {entry.action}
        </code>
        <time
          dateTime={entry.occurredAt.toISOString()}
          className="text-xs text-ink-muted sm:text-sm"
        >
          {format.dateTime(entry.occurredAt, "longDateTime")}
        </time>
      </p>
      <dl className="mt-2.5 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm sm:mt-3 sm:gap-x-4 sm:gap-y-2 sm:text-body [&_dt]:font-semibold [&_dt]:text-ink-muted">
        <dt>{t("who")}</dt>
        <dd className="min-w-0 text-ink wrap-anywhere">
          <span>{who}</span>
          {actor.userId ? (
            <>
              {" "}
              <SiteLink
                href={auditHref({ person: actor.userId })}
                className={LINK}
              >
                {t("personLink")}
              </SiteLink>
            </>
          ) : null}
        </dd>
        <dt>{t("entity")}</dt>
        <dd className="min-w-0 text-ink wrap-anywhere">
          <span>{t("entityValue", { type: entity.type, id: entity.id })}</span>
          {entity.type === "user" && entity.id !== actor.userId ? (
            <>
              {" "}
              <SiteLink
                href={auditHref({ person: entity.id })}
                className={LINK}
              >
                {t("personLink")}
              </SiteLink>
            </>
          ) : null}
        </dd>
      </dl>
      <details className="mt-2.5 min-w-0 border-t border-border pt-1 sm:mt-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-2 py-2 text-sm font-semibold text-link hover:bg-surface-muted hover:text-link-hover active:bg-surface-muted [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">{t("details")}</span>
          {/* Its own <details> only: group-open would match an open parent. */}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-ink-muted transition-transform duration-200 [details[open]>summary>&]:rotate-180"
          />
        </summary>
        <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:text-body [&_dt]:font-semibold [&_dt]:text-ink">
          {change.kind === "grants" ? (
            <>
              {change.added.length > 0 ? (
                <>
                  <dt>{t("added")}</dt>
                  <dd className="min-w-0 text-ink wrap-anywhere">
                    {grants(change.added)}
                  </dd>
                </>
              ) : null}
              {change.removed.length > 0 ? (
                <>
                  <dt>{t("removed")}</dt>
                  <dd className="min-w-0 text-ink wrap-anywhere">
                    {grants(change.removed)}
                  </dd>
                </>
              ) : null}
              <dt>{t("before")}</dt>
              <dd className="min-w-0 text-ink wrap-anywhere">
                {grants(change.before)}
              </dd>
              <dt>{t("after")}</dt>
              <dd className="min-w-0 text-ink wrap-anywhere">
                {grants(change.after)}
              </dd>
            </>
          ) : (
            <>
              <dt>{t("before")}</dt>
              <dd className="min-w-0 text-ink">{json(change.before)}</dd>
              <dt>{t("after")}</dt>
              <dd className="min-w-0 text-ink">{json(change.after)}</dd>
            </>
          )}
          {entry.ip ? (
            <>
              <dt>{t("ip")}</dt>
              <dd className="min-w-0 text-ink wrap-anywhere">{entry.ip}</dd>
            </>
          ) : null}
        </dl>
      </details>
    </li>
  );
}

async function Pages({
  filters,
  nextCursor,
}: {
  filters: AuditFilters;
  nextCursor: string | null;
}) {
  if (!filters.cursor && !nextCursor) return null;
  const t = await getTranslations("adminAudit");
  return (
    <nav aria-label={t("pages")} className="mt-6 flex flex-wrap gap-3">
      {filters.cursor ? (
        <ButtonLink
          href={auditHref({ ...filters, cursor: undefined })}
          variant="secondary"
        >
          {t("newest")}
        </ButtonLink>
      ) : null}
      {nextCursor ? (
        <ButtonLink
          href={auditHref({ ...filters, cursor: nextCursor })}
          variant="secondary"
        >
          {t("older")}
        </ButtonLink>
      ) : null}
    </nav>
  );
}
