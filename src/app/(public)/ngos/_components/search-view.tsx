import { ChevronDown, Globe, Mail, MapPin, Phone } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { FormAlert, SelectField, TextField } from "@/components/form";
import { inputBaseStyles } from "@/components/form/text-field";
import { ButtonLink, buttonStyles } from "@/components/site/button-link";
import { Chip } from "@/components/site/chip";
import { SectionHeading } from "@/components/site/heading";
import { SiteLink } from "@/components/site/site-link";
import { publicListingPath } from "@/lib/app-routes";
import { formatPhoneNumber, type E164Phone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import {
  DEFAULT_RADIUS_KM,
  DIRECTORY_SERVICES,
  LISTING_TYPES,
  QUERY_MAX_LENGTH,
  RADIUS_OPTIONS_KM,
  SEARCH_RESULT_LIMIT,
  type SearchField,
  type SearchListingsInput,
  type SearchListingsResult,
  type SearchResult,
} from "@/server/modules/directory";
import { LOCATION_DECIMALS } from "@/server/modules/directory/domain/geo";

import { UseMyLocation } from "./use-my-location";

const PATH = ROUTES.ngos.path;
const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-6";
const LINK =
  "inline-flex min-h-11 items-center gap-2 font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover active:text-link-hover active:decoration-3 wrap-anywhere";

const FIELDS = ["q", "type", "pin", "lat", "lng", "service", "radius"] as const;

/** The query string's supported directory search fields. */
export function searchFrom(
  query: Record<string, string | string[] | undefined>
): SearchListingsInput {
  const input: SearchListingsInput = {};
  for (const field of FIELDS) {
    const value = query[field];
    if (value !== undefined) input[field] = value;
  }
  return input;
}

export const singleParam = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : "";

const hasParam = (value: string | string[] | undefined) =>
  Array.isArray(value)
    ? value.length > 0
    : typeof value === "string" && value.trim() !== "";

/** Whether the visitor narrowed the directory beyond browsing all listings. */
export function hasActiveFilters(input: SearchListingsInput): boolean {
  return Boolean(
    hasParam(input.q) ||
    hasParam(input.type) ||
    hasParam(input.pin) ||
    hasParam(input.lat) ||
    hasParam(input.lng) ||
    hasParam(input.service)
  );
}

export type SearchFormValues = {
  q: string;
  type: string;
  pin: string;
  service: string;
  radius: string;
};

const EMPTY_VALUES: SearchFormValues = {
  q: "",
  type: "",
  pin: "",
  service: "",
  radius: String(DEFAULT_RADIUS_KM),
};

export async function SearchForm({
  values = EMPTY_VALUES,
  result,
  hasFilters = false,
}: {
  values?: SearchFormValues;
  result?: SearchListingsResult;
  hasFilters?: boolean;
}) {
  const [t, services, types] = await Promise.all([
    getTranslations("directory.search"),
    getTranslations("directory.services"),
    getTranslations("directory.type"),
  ]);
  const problems: Partial<Record<SearchField, string>> = {};
  if (result && !result.ok) {
    if (result.error === "unknown_pin_code") {
      problems.pin = t("errors.pin.unknown");
    } else {
      for (const [field, problem] of Object.entries(result.problems)) {
        problems[field as SearchField] = t(
          `errors.${field as SearchField}.${problem}` as Parameters<typeof t>[0]
        );
      }
    }
  }
  const radius = values.radius || String(DEFAULT_RADIUS_KM);
  const point =
    result?.ok && result.origin?.kind === "point" ? result.origin : null;
  const formKey = [
    values.q,
    values.type,
    values.pin,
    values.service,
    radius,
    point ? `${point.latitude},${point.longitude}` : "",
  ].join("\0");

  return (
    // Block: before Safari 17 <search> is an unknown, inline element.
    <search aria-labelledby="directory-search" className={`mt-8 block ${CARD}`}>
      <SectionHeading id="directory-search" title={t("form.title")} />
      {problems.location ? (
        <FormAlert tone="danger" label={t("errors.title")} className="mt-4">
          {problems.location}
        </FormAlert>
      ) : null}
      <form
        key={formKey}
        method="get"
        action={PATH}
        className="mt-5 flex flex-col gap-5"
      >
        {point ? (
          <>
            {/* Keep the validated, coarsened point when refining filters.
                A typed pin code takes precedence in the search parser. */}
            <input
              type="hidden"
              name="lat"
              value={point.latitude.toFixed(LOCATION_DECIMALS)}
            />
            <input
              type="hidden"
              name="lng"
              value={point.longitude.toFixed(LOCATION_DECIMALS)}
            />
            <p className="text-sm text-ink-muted">{t("form.locationActive")}</p>
          </>
        ) : null}
        <div className="grid gap-5 md:grid-cols-3">
          <TextField
            id="search-q"
            name="q"
            label={t("form.q")}
            hint={t("form.qHint")}
            error={problems.q}
            defaultValue={values.q}
            maxLength={QUERY_MAX_LENGTH}
            className="md:col-span-2"
          />
          <SelectField
            id="search-type"
            name="type"
            label={t("form.type")}
            placeholder={t("form.anyType")}
            error={problems.type}
            defaultValue={values.type}
            options={LISTING_TYPES.map((type) => ({
              value: type,
              label: types(type),
            }))}
          />
          <TextField
            id="search-pin"
            name="pin"
            label={t("form.pin")}
            hint={t("form.pinHint")}
            error={problems.pin}
            defaultValue={values.pin}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={7}
          />
          <SelectField
            id="search-service"
            name="service"
            label={t("form.service")}
            placeholder={t("form.anyService")}
            error={problems.service}
            defaultValue={values.service}
            options={DIRECTORY_SERVICES.map((service) => ({
              value: service,
              label: services(service),
            }))}
          />
          <div className="flex min-w-0 flex-col gap-2">
            <label
              htmlFor="search-radius"
              className="font-semibold text-ink wrap-anywhere"
            >
              {t("form.radius")}
            </label>
            {problems.radius ? (
              <p id="search-radius-error" className="font-semibold text-danger">
                {problems.radius}
              </p>
            ) : null}
            <div className="relative min-w-0">
              <select
                id="search-radius"
                name="radius"
                defaultValue={radius}
                aria-describedby={
                  problems.radius ? "search-radius-error" : undefined
                }
                aria-invalid={problems.radius ? true : undefined}
                className={`${inputBaseStyles} appearance-none pe-11`}
              >
                {RADIUS_OPTIONS_KM.map((km) => (
                  <option key={km} value={String(km)}>
                    {t("form.radius_option", { km })}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute end-4 top-1/2 size-5 -translate-y-1/2 text-ink-muted"
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonStyles()}>
              {t("form.submit")}
            </button>
            {hasFilters ? (
              <ButtonLink href={PATH} variant="quiet">
                {t("form.clear")}
              </ButtonLink>
            ) : null}
          </div>
          <div className="flex min-w-0 max-w-full flex-col gap-2 sm:max-w-md">
            <p className="text-ink">{t("form.or")}</p>
            <UseMyLocation
              path={PATH}
              labels={{
                useLocation: t("form.useLocation"),
                locating: t("form.locating"),
                denied: t("form.locationDenied"),
                unavailable: t("form.locationUnavailable"),
                privacy: t("form.locationPrivacy"),
              }}
            />
          </div>
        </div>
      </form>
    </search>
  );
}

export async function Results({
  result,
  hasFilters,
}: {
  result: Extract<SearchListingsResult, { ok: true }>;
  hasFilters: boolean;
}) {
  const [t, services, types] = await Promise.all([
    getTranslations("directory.search"),
    getTranslations("directory.services"),
    getTranslations("directory.type"),
  ]);
  const { origin, results } = result;
  const count = results.length;
  const summary =
    origin === null
      ? t("results.all", { count })
      : origin.kind === "pin"
        ? t("results.fromPin", {
            count,
            km: result.radiusKm,
            pinCode: origin.pinCode,
            district: origin.district ?? "none",
          })
        : t("results.fromPoint", { count, km: result.radiusKm });
  return (
    <section aria-labelledby="directory-results" className="mt-10">
      <SectionHeading id="directory-results" title={t("results.title")} />
      <p className="mt-3 text-lead text-ink">
        {summary}
        {result.query ? (
          <>
            {" "}
            <span className="text-ink-muted">
              {t("results.forQuery", { query: result.query })}
            </span>
          </>
        ) : null}
        {result.type ? (
          <>
            {" "}
            <span className="text-ink-muted">
              {t("results.forType", { type: types(result.type) })}
            </span>
          </>
        ) : null}
        {result.service ? (
          <>
            {" "}
            <span className="text-ink-muted">
              {t("results.forService", {
                service: services(result.service),
              })}
            </span>
          </>
        ) : null}
      </p>
      {count === 0 ? (
        <p className="mt-3 text-ink">
          {origin !== null
            ? t("results.empty")
            : hasFilters
              ? t("results.emptyBrowse")
              : t("results.noneYet")}
        </p>
      ) : (
        <>
          {origin !== null ? (
            <p className="mt-2 text-sm text-ink-muted">
              {t("results.approximate")}
            </p>
          ) : null}
          <ol className="mt-6 grid gap-5 lg:grid-cols-2">
            {results.map((found) => (
              <li key={found.listing.slug}>
                <ResultCard found={found} />
              </li>
            ))}
          </ol>
          {result.truncated ? (
            <p className="mt-6 text-ink">
              {origin !== null
                ? t("results.truncated", { limit: SEARCH_RESULT_LIMIT })
                : t("results.truncatedBrowse", { limit: SEARCH_RESULT_LIMIT })}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

async function ResultCard({ found }: { found: SearchResult }) {
  const [t, types, services] = await Promise.all([
    getTranslations("directory.search.results"),
    getTranslations("directory.type"),
    getTranslations("directory.services"),
  ]);
  const { listing, distance } = found;
  const { contact } = listing;
  const hasContact = Boolean(contact.phone ?? contact.email ?? contact.website);
  const headingId = `result-${listing.slug}`;
  return (
    <article aria-labelledby={headingId} className={`${CARD} h-full`}>
      <p className="flex flex-wrap items-center gap-2">
        {distance ? (
          <Chip tone="green" icon={<MapPin aria-hidden="true" />}>
            {distance.kind === "under"
              ? t("distance_under")
              : t("distance_about", { km: distance.km })}
          </Chip>
        ) : null}
        <Chip>{types(listing.type)}</Chip>
      </p>
      <h3 id={headingId} className="mt-4 text-lead font-bold text-ink">
        <SiteLink href={publicListingPath(listing.slug)} className={LINK}>
          {listing.name}
        </SiteLink>
      </h3>
      <p className="mt-1 text-ink-muted">
        {t("place", {
          city: listing.city,
          state: listing.state,
          pinCode: listing.pinCode,
        })}
      </p>
      <h4 className="mt-4 font-semibold text-ink">{t("services")}</h4>
      <ul className="mt-2 flex flex-wrap gap-2">
        {listing.services.map((service) => (
          <li key={service}>
            <Chip tone="blue">{services(service)}</Chip>
          </li>
        ))}
      </ul>
      <h4 className="mt-4 font-semibold text-ink">{t("contact")}</h4>
      {hasContact ? (
        <ul className="mt-1 flex flex-col">
          {contact.phone ? (
            <li>
              <a href={`tel:${contact.phone}`} className={LINK}>
                <Phone aria-hidden="true" className="size-5" />
                {formatPhoneNumber(contact.phone as E164Phone)}
              </a>
            </li>
          ) : null}
          {contact.email ? (
            <li>
              <a href={`mailto:${contact.email}`} className={LINK}>
                <Mail aria-hidden="true" className="size-5" />
                {contact.email}
              </a>
            </li>
          ) : null}
          {contact.website ? (
            <li>
              <a
                href={contact.website}
                rel="nofollow noopener noreferrer"
                className={LINK}
              >
                <Globe aria-hidden="true" className="size-5" />
                {new URL(contact.website).host}
              </a>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="mt-1 text-ink">{t("noContact")}</p>
      )}
    </article>
  );
}
