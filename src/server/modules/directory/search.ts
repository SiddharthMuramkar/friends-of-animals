// Search the directory: verified listings by name, city, state, type,
// service, and optionally within a radius of a pin code or the visitor's
// location (nearest first). Without a pin code or location, browses all
// matching verified listings alphabetically — including those whose pin
// code is not in `pincode_location`.
//
//   searchListings({ q?, type?, pin | lat+lng, service?, radius? })   (anyone)
//
// When measuring distance, a listing sits at its pin code's centre
// (`pincode_location`), never at its address, so distances are approximate
// and shown that way. Distance is measured in plain SQL with the haversine
// formula on earthdistance's sphere: the earthdistance extension waits on,
// and PGlite would need it loaded too. A box on latitude and longitude
// narrows the rows first. ./domain/geo.ts holds the same maths in
// TypeScript.

import { and, asc, between, eq, ilike, or, sql } from "drizzle-orm";

import { authorize } from "../../access/can";
import { directoryListing, pincodeLocation } from "../../db/schema";
import { ownerNotSuspended } from "../../identity/suspension";
import type { UseCaseContext } from "../../use-cases";
import {
  DIRECTORY_SERVICES,
  LISTING_TYPES,
  type DirectoryService,
  type ListingType,
} from "./domain/catalogue";
import {
  approximateDistance,
  boxAround,
  EARTH_RADIUS_METRES,
  type ApproximateDistance,
  type GeoPoint,
} from "./domain/geo";
import { toPublicListing, type PublicListing } from "./domain/public-listing";
import {
  parseDirectorySearch,
  type RadiusKm,
  type SearchField,
  type SearchFieldError,
} from "./domain/search-input";
import { pincodeCentre } from "./pincodes";
import { storedListingOf } from "./stored-listing";

/** The query string's fields, as the /ngos search form sends them. */
export type SearchListingsInput = Partial<
  Record<
    "q" | "type" | "pin" | "lat" | "lng" | "service" | "radius",
    string | string[]
  >
>;

/** At most this many results, nearest first (or alphabetical when browsing). */
export const SEARCH_RESULT_LIMIT = 50;

export type SearchResult = {
  listing: PublicListing;
  /** From the search's origin to the listing's pin-code centre, or null when browsing without an origin. */
  distanceMetres: number | null;
  /** How the distance is shown: never more precise than a pin code, or null without an origin. */
  distance: ApproximateDistance | null;
};

/** Where the search measured from. */
export type SearchedFrom =
  | ({
      kind: "pin";
      pinCode: string;
      district: string | null;
      state: string | null;
    } & GeoPoint)
  | ({ kind: "point" } & GeoPoint);

export type SearchListingsResult =
  | {
      ok: true;
      origin: SearchedFrom | null;
      query: string | null;
      type: ListingType | null;
      service: DirectoryService | null;
      radiusKm: RadiusKm;
      results: SearchResult[];
      /** More listings match than the limit shows. */
      truncated: boolean;
    }
  | {
      ok: false;
      error: "invalid_input";
      fields: SearchField[];
      problems: Partial<Record<SearchField, SearchFieldError>>;
    }
  | { ok: false; error: "unknown_pin_code" };

/** `text` for LIKE/ILIKE, with its wildcards and escape character taken literally. */
function literal(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function listingFilters(
  query: string | null,
  type: ListingType | null,
  service: DirectoryService | null
) {
  const pattern = query === null ? null : `%${literal(query)}%`;
  return [
    eq(directoryListing.status, "verified"),
    type === null ? undefined : eq(directoryListing.type, type),
    service === null
      ? undefined
      : sql`${directoryListing.services} @> ARRAY[${service}]::directory_service[]`,
    pattern === null
      ? undefined
      : or(
          ilike(directoryListing.name, pattern),
          ilike(directoryListing.city, pattern),
          ilike(directoryListing.state, pattern)
        ),
  ];
}

const radians = (degrees: unknown) => sql`radians(${degrees})`;

/** Metres from `origin` to the listing's pin-code centre, in SQL. */
function distanceFrom(origin: GeoPoint) {
  const lat = sql`${origin.latitude}::double precision`;
  const lng = sql`${origin.longitude}::double precision`;
  const halfLat = sql`sin((${radians(pincodeLocation.latitude)} - ${radians(lat)}) / 2)`;
  const halfLng = sql`sin((${radians(pincodeLocation.longitude)} - ${radians(lng)}) / 2)`;
  return sql<number>`(2 * ${EARTH_RADIUS_METRES}::double precision * asin(least(1, sqrt(
    ${halfLat} * ${halfLat}
    + cos(${radians(lat)}) * cos(${radians(pincodeLocation.latitude)}) * ${halfLng} * ${halfLng}
  ))))`.mapWith(Number);
}

export async function searchListings(
  ctx: UseCaseContext,
  input: SearchListingsInput = {}
): Promise<SearchListingsResult> {
  await authorize(ctx, "directory.read_public");
  const parsed = parseDirectorySearch(input, DIRECTORY_SERVICES, LISTING_TYPES);
  if (!parsed.ok) {
    return {
      ok: false,
      error: "invalid_input",
      fields: Object.keys(parsed.errors) as SearchField[],
      problems: parsed.errors,
    };
  }
  const { origin: from, query, type, service, radiusKm } = parsed.value;
  const filters = [
    ...listingFilters(query, type, service),
    await ownerNotSuspended(ctx.db, directoryListing.ownerUserId),
  ];

  if (from === null) {
    const rows = await ctx.db
      .select()
      .from(directoryListing)
      .where(and(...filters))
      .orderBy(asc(directoryListing.name), asc(directoryListing.id))
      .limit(SEARCH_RESULT_LIMIT + 1);

    const results: SearchResult[] = [];
    for (const row of rows.slice(0, SEARCH_RESULT_LIMIT)) {
      const listing = toPublicListing(storedListingOf(ctx, row));
      if (!listing) continue;
      results.push({
        listing,
        distanceMetres: null,
        distance: null,
      });
    }
    return {
      ok: true,
      origin: null,
      query,
      type,
      service,
      radiusKm,
      results,
      truncated: rows.length > SEARCH_RESULT_LIMIT,
    };
  }

  let origin: SearchedFrom;
  if (from.kind === "pin") {
    const centre = await pincodeCentre(ctx.db, from.pinCode);
    if (!centre) return { ok: false, error: "unknown_pin_code" };
    origin = { kind: "pin", ...centre };
  } else {
    origin = { kind: "point", ...from.point };
  }

  const radiusMetres = radiusKm * 1000;
  const box = boxAround(origin, radiusMetres);
  const metres = distanceFrom(origin);
  const rows = await ctx.db
    .select({ row: directoryListing, metres })
    .from(directoryListing)
    .innerJoin(
      pincodeLocation,
      eq(pincodeLocation.pinCode, directoryListing.pinCode)
    )
    .where(
      and(
        ...filters,
        between(pincodeLocation.latitude, box.minLatitude, box.maxLatitude),
        between(pincodeLocation.longitude, box.minLongitude, box.maxLongitude),
        sql`${metres} <= ${radiusMetres}`
      )
    )
    .orderBy(asc(metres), asc(directoryListing.name), asc(directoryListing.id))
    .limit(SEARCH_RESULT_LIMIT + 1);

  const results: SearchResult[] = [];
  for (const { row, metres: distanceMetres } of rows.slice(
    0,
    SEARCH_RESULT_LIMIT
  )) {
    const listing = toPublicListing(storedListingOf(ctx, row));
    if (!listing) continue;
    results.push({
      listing,
      distanceMetres,
      distance: approximateDistance(distanceMetres),
    });
  }
  return {
    ok: true,
    origin,
    query,
    type,
    service,
    radiusKm,
    results,
    truncated: rows.length > SEARCH_RESULT_LIMIT,
  };
}
