import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_RADIUS_KM,
  LISTING_TYPES,
  type SearchListingsResult,
  type SearchResult,
} from "@/server/modules/directory";
import { renderHtml, visibleText } from "@/test/render";

import {
  Results,
  SearchForm,
  hasActiveFilters,
  searchFrom,
} from "./search-view";
import { locationSearchParams, tidySearchFormData } from "./use-my-location";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const sampleListing = (
  overrides: Partial<SearchResult["listing"]> = {}
): SearchResult["listing"] => ({
  slug: "pune-paws",
  type: "shelter",
  name: "Pune Paws Shelter",
  description: "Caring for injured street dogs.",
  services: ["rescue", "shelter"],
  city: "Pune",
  state: "Maharashtra",
  pinCode: "411002",
  contact: { phone: "+919999900001" },
  ...overrides,
});

describe("searchFrom and hasActiveFilters", () => {
  it("keeps the supported search fields and returns an empty input when browsing all", () => {
    expect(searchFrom({})).toEqual({});
    expect(
      searchFrom({
        q: "Pune",
        type: "shelter",
        pin: "411001",
        service: "rescue",
        radius: "25",
        utm_source: "ignored",
      })
    ).toEqual({
      q: "Pune",
      type: "shelter",
      pin: "411001",
      service: "rescue",
      radius: "25",
    });
  });

  it("detects when any browse or location filter is active", () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(
      hasActiveFilters({
        q: "   ",
        type: "",
        pin: "",
        service: "",
        radius: "10",
      })
    ).toBe(false);
    expect(hasActiveFilters({ q: "Pune" })).toBe(true);
    expect(hasActiveFilters({ type: "ngo" })).toBe(true);
    expect(hasActiveFilters({ pin: "411001" })).toBe(true);
    expect(hasActiveFilters({ lat: "18.52", lng: "73.86" })).toBe(true);
    expect(hasActiveFilters({ service: "rescue" })).toBe(true);
  });
});

describe("SearchForm", () => {
  it("renders text search, listing type, pin code, service and radius in form order", async () => {
    const html = await renderHtml(<SearchForm />);
    const text = visibleText(html);

    expect(text).toContain("Name, city or state");
    expect(text).toContain("Type");
    expect(text).toContain("Any type");
    expect(text).not.toContain("Clear filters");
    for (const type of LISTING_TYPES) {
      expect(html).toContain(`value="${type}"`);
    }
    const pinIndex = html.indexOf('name="pin"');
    const serviceIndex = html.indexOf('name="service"');
    const radiusIndex = html.indexOf('name="radius"');
    expect(pinIndex).toBeGreaterThan(-1);
    expect(serviceIndex).toBeGreaterThan(pinIndex);
    expect(radiusIndex).toBeGreaterThan(serviceIndex);
  });

  it("shows errors for invalid q and type and offers a clear link when filters are active", async () => {
    const result: SearchListingsResult = {
      ok: false,
      error: "invalid_input",
      fields: ["q", "type"],
      problems: { q: "invalid", type: "invalid" },
    };
    const html = await renderHtml(
      <SearchForm
        values={{
          q: "x".repeat(101),
          type: "clinic",
          pin: "",
          service: "",
          radius: String(DEFAULT_RADIUS_KM),
        }}
        result={result}
        hasFilters
      />
    );
    const text = visibleText(html);

    expect(text).toContain("Keep your search to 100 characters or fewer.");
    expect(text).toContain("Choose a type from the list.");
    expect(text).toContain("Clear filters");
    expect(html).toContain('href="/ngos"');
  });
});

describe("Results", () => {
  it("renders browse results without distance chips or approximate-distance copy when origin is null", async () => {
    const result: Extract<SearchListingsResult, { ok: true }> = {
      ok: true,
      origin: null,
      query: "Pune",
      type: "shelter",
      service: "rescue",
      radiusKm: DEFAULT_RADIUS_KM,
      results: [
        {
          listing: sampleListing(),
          distanceMetres: null,
          distance: null,
        },
        {
          listing: sampleListing({
            slug: "satara-shelter",
            name: "Satara Safe Shelter",
            city: "Satara",
            pinCode: "415099",
          }),
          distanceMetres: null,
          distance: null,
        },
      ],
      truncated: false,
    };

    const html = await renderHtml(<Results result={result} hasFilters />);
    const text = visibleText(html);

    expect(text).toContain("2 checked listings");
    expect(text).toContain("Matching “Pune”");
    expect(text).toContain("Type: Shelter");
    expect(text).toContain("Offering: Rescue");
    expect(text).toContain("Pune Paws Shelter");
    expect(text).toContain("Satara Safe Shelter");
    expect(text).not.toContain("within");
    expect(text).not.toContain("Distances are measured");
    expect(text).not.toContain("km away");
  });

  it("distinguishes empty filtered browse from an empty directory and shows browse truncation copy", async () => {
    const emptyFiltered: Extract<SearchListingsResult, { ok: true }> = {
      ok: true,
      origin: null,
      query: "Nowhere",
      type: null,
      service: null,
      radiusKm: DEFAULT_RADIUS_KM,
      results: [],
      truncated: false,
    };
    const emptyFilteredText = visibleText(
      await renderHtml(<Results result={emptyFiltered} hasFilters />)
    );
    expect(emptyFilteredText).toContain("No checked listings");
    expect(emptyFilteredText).toContain(
      "Try a different name or place, or clear a filter."
    );

    const emptyAll: Extract<SearchListingsResult, { ok: true }> = {
      ...emptyFiltered,
      query: null,
    };
    const emptyAllText = visibleText(
      await renderHtml(<Results result={emptyAll} hasFilters={false} />)
    );
    expect(emptyAllText).toContain(
      "No checked listings are on the directory yet."
    );

    const truncatedBrowse: Extract<SearchListingsResult, { ok: true }> = {
      ...emptyAll,
      results: [
        { listing: sampleListing(), distanceMetres: null, distance: null },
      ],
      truncated: true,
    };
    const truncatedText = visibleText(
      await renderHtml(<Results result={truncatedBrowse} hasFilters={false} />)
    );
    expect(truncatedText).toContain("Showing the first 50.");
  });

  it("keeps distance chips, summary and approximate-distance copy for PIN searches", async () => {
    const result: Extract<SearchListingsResult, { ok: true }> = {
      ok: true,
      origin: {
        kind: "pin",
        pinCode: "411001",
        district: "Pune",
        state: "Maharashtra",
        latitude: 18.52,
        longitude: 73.86,
      },
      query: null,
      type: null,
      service: null,
      radiusKm: 10,
      results: [
        {
          listing: sampleListing({ pinCode: "411001" }),
          distanceMetres: 400,
          distance: { kind: "under", km: 1 },
        },
      ],
      truncated: false,
    };

    const html = await renderHtml(<Results result={result} hasFilters />);
    const text = visibleText(html);

    expect(text).toContain("1 checked listing within 10 km of 411001 (Pune)");
    expect(text).toContain("Distances are measured between pin-code centres");
    expect(text).toContain("Less than 1 km away");
  });

  it("renders point-origin hidden inputs, active location notice and every error message cleanly", async () => {
    const pointResult: Extract<SearchListingsResult, { ok: true }> = {
      ok: true,
      origin: { kind: "point", latitude: 18.63, longitude: 73.8 },
      query: null,
      type: null,
      service: null,
      radiusKm: 25,
      results: [],
      truncated: false,
    };
    const formHtml = await renderHtml(
      <SearchForm result={pointResult} hasFilters />
    );
    expect(formHtml).toContain('name="lat" value="18.63"');
    expect(formHtml).toContain('name="lng" value="73.80"');
    expect(visibleText(formHtml)).toContain(
      "Searching from your approximate location."
    );

    const resultsText = visibleText(
      await renderHtml(<Results result={pointResult} hasFilters />)
    );
    expect(resultsText).toContain(
      "No checked listings within 25 km of your location"
    );
    expect(resultsText).toContain("Try a longer distance, or any service.");

    const allErrors: SearchListingsResult = {
      ok: false,
      error: "invalid_input",
      fields: ["q", "type", "pin", "location", "service", "radius"],
      problems: {
        q: "invalid",
        type: "invalid",
        pin: "invalid",
        location: "outside_india",
        service: "invalid",
        radius: "invalid",
      },
    };
    const errorHtml = await renderHtml(
      <SearchForm result={allErrors} hasFilters />
    );
    const errorText = visibleText(errorHtml);
    expect(errorText).toContain("Keep your search to 100 characters or fewer.");
    expect(errorText).toContain("Choose a type from the list.");
    expect(errorText).toContain(
      "Enter a six-digit pin code, for example 411001."
    );
    expect(errorText).toContain("The directory covers India only.");
    expect(errorText).toContain("Choose a service from the list.");
    expect(errorText).toContain("Choose a distance from the list.");
    expect(errorHtml).toMatch(
      /<p id="search-radius-error"[^>]*>.*?<svg\b[^>]*aria-hidden="true".*?Choose a distance from the list\./
    );
    expect(errorHtml).toContain(
      "grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]"
    );

    const unknownPinText = visibleText(
      await renderHtml(
        <SearchForm
          result={{ ok: false, error: "unknown_pin_code" }}
          hasFilters
        />
      )
    );
    expect(unknownPinText).toContain(
      "We don't know where this pin code is yet. Try a pin code nearby."
    );
  });
});

describe("UseMyLocation form helpers", () => {
  it("strips empty q/type and supersedes lat/lng when a pin code is entered", () => {
    const formData = new FormData();
    formData.set("lat", "18.63");
    formData.set("lng", "73.80");
    formData.set("q", "   ");
    formData.set("type", "");
    formData.set("pin", "411018");
    formData.set("service", "");
    formData.set("radius", "5");

    tidySearchFormData(formData);

    expect(Array.from(formData.entries())).toEqual([
      ["pin", "411018"],
      ["service", ""],
      ["radius", "5"],
    ]);
  });

  it("keeps non-empty q/type and active lat/lng when pin is blank", () => {
    const formData = new FormData();
    formData.set("lat", "18.63");
    formData.set("lng", "73.80");
    formData.set("q", "Pune");
    formData.set("type", "shelter");
    formData.set("pin", "");
    formData.set("service", "rescue");
    formData.set("radius", "25");

    tidySearchFormData(formData);

    expect(Array.from(formData.entries())).toEqual([
      ["lat", "18.63"],
      ["lng", "73.80"],
      ["q", "Pune"],
      ["type", "shelter"],
      ["pin", ""],
      ["service", "rescue"],
      ["radius", "25"],
    ]);
  });

  it("builds rounded location search params while keeping active q/type/service/radius", () => {
    const emptyFields = new FormData();
    emptyFields.set("q", "");
    emptyFields.set("type", "");
    emptyFields.set("service", "");
    emptyFields.set("radius", "10");
    expect(
      locationSearchParams(
        { latitude: 18.63021, longitude: 73.80044 },
        emptyFields
      ).toString()
    ).toBe("lat=18.63&lng=73.80&radius=10");

    const filledFields = new FormData();
    filledFields.set("q", "  Paws  ");
    filledFields.set("type", "ngo");
    filledFields.set("service", "veterinary_care");
    filledFields.set("radius", "25");
    expect(
      locationSearchParams(
        { latitude: 18.63021, longitude: 73.80044 },
        filledFields
      ).toString()
    ).toBe(
      "lat=18.63&lng=73.80&q=Paws&type=ngo&service=veterinary_care&radius=25"
    );
  });
});
