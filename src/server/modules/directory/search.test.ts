import { describe, expect, it } from "vitest";

import { createHarness, type Harness } from "@/test/harness";

import { signedInStaff, verifiedListing } from "./testing";

// Pin-code centres around central Pune. The distances from 411001 were
// worked out by hand with the haversine formula on earthdistance's sphere
// (radius 6378168 m), the same values as ./domain/geo.test.ts, and checked
// with an independent script; the search's SQL must agree to a millimetre.
const CENTRES = [
  { pinCode: "411001", place: "Pune GPO", latitude: 18.52, longitude: 73.86 },
  { pinCode: "411004", place: "Deccan", latitude: 18.52, longitude: 73.84 },
  { pinCode: "411038", place: "Kothrud", latitude: 18.51, longitude: 73.81 },
  {
    pinCode: "411014",
    place: "Viman Nagar",
    latitude: 18.57,
    longitude: 73.91,
  },
  { pinCode: "412105", place: "Alandi", latitude: 18.68, longitude: 73.9 },
  { pinCode: "410506", place: "Talegaon", latitude: 18.73, longitude: 73.68 },
  {
    pinCode: "400001",
    place: "Mumbai Fort",
    latitude: 18.94,
    longitude: 72.84,
  },
] as const;

const HAND_COMPUTED_METRES = {
  "411001": 0,
  "411004": 2111.1017,
  "411038": 5394.0274,
  "411014": 7669.8705,
  "412105": 18304.3521,
  "410506": 30117.1993,
  "400001": 117257.3178,
} as const;

async function puneWorld(h: Harness) {
  await h.seed.pincodeCentres(
    CENTRES.map(({ pinCode, latitude, longitude }) => ({
      pinCode,
      latitude,
      longitude,
      district: "Pune",
      state: "Maharashtra",
      postOffices: 1,
    }))
  );
  // Listed out of distance order, so the order can't come from insertion.
  const listings: Record<string, string> = {};
  for (const centre of [...CENTRES].reverse()) {
    const { slug } = await h.seed.directoryListing({
      name: `${centre.place} Paws`,
      pinCode: centre.pinCode,
      city: centre.place,
      services:
        centre.pinCode === "411038" ? ["shelter"] : ["rescue", "shelter"],
    });
    listings[centre.pinCode] = slug;
  }
  return listings;
}

describe("searchListings", () => {
  it("lists verified listings within the radius, nearest first, at the hand-computed distances", async () => {
    const h = await createHarness();
    const slugs = await puneWorld(h);

    const result = await h
      .as(h.visitor())
      .searchListings({ pin: "411001", radius: "50" });

    expect(result).toMatchObject({
      ok: true,
      origin: { kind: "pin", pinCode: "411001", district: "Pune" },
      query: null,
      type: null,
      radiusKm: 50,
      service: null,
      truncated: false,
    });
    if (!result.ok) return;
    // Mumbai Fort, 117 km away, is outside 50 km.
    const order = [
      "411001",
      "411004",
      "411038",
      "411014",
      "412105",
      "410506",
    ] as const;
    expect(result.results.map((r) => r.listing.slug)).toEqual(
      order.map((pin) => slugs[pin])
    );
    result.results.forEach((found, index) => {
      expect(found.distanceMetres).toBeCloseTo(
        HAND_COMPUTED_METRES[order[index]!],
        3
      );
    });
    expect(result.results.map((r) => r.distance)).toEqual([
      { kind: "under", km: 1 },
      { kind: "about", km: 2.1 },
      { kind: "about", km: 5.4 },
      { kind: "about", km: 7.7 },
      { kind: "about", km: 18 },
      { kind: "about", km: 30 },
    ]);
  });

  it("leaves out listings beyond a smaller radius", async () => {
    const h = await createHarness();
    const slugs = await puneWorld(h);

    const result = await h
      .as(h.visitor())
      .searchListings({ pin: "411001", radius: "5" });

    expect(result.ok && result.results.map((r) => r.listing.slug)).toEqual([
      slugs["411001"],
      slugs["411004"],
    ]);
  });

  it("gives a pin-code search and a location search from the same point the same results", async () => {
    const h = await createHarness();
    await puneWorld(h);

    const byPin = await h
      .as(h.visitor())
      .searchListings({ pin: "411001", radius: "25", service: "rescue" });
    const byPoint = await h.as(h.visitor()).searchListings({
      lat: "18.520",
      lng: "73.860",
      radius: "25",
      service: "rescue",
    });

    expect(byPin.ok).toBe(true);
    expect(byPoint).toMatchObject({
      ok: true,
      origin: { kind: "point", latitude: 18.52, longitude: 73.86 },
    });
    if (!byPin.ok || !byPoint.ok) return;
    expect(byPoint.results).toEqual(byPin.results);
    expect(byPin.results).toHaveLength(4);
  });

  it("finds only listings offering the chosen service", async () => {
    const h = await createHarness();
    const slugs = await puneWorld(h);

    const rescue = await h
      .as(h.visitor())
      .searchListings({ pin: "411001", radius: "10", service: "rescue" });

    // Kothrud's listing is a shelter only.
    expect(rescue.ok && rescue.results.map((r) => r.listing.slug)).toEqual([
      slugs["411001"],
      slugs["411004"],
      slugs["411014"],
    ]);
  });

  it("never shows a listing that isn't verified, to anyone, staff included", async () => {
    const h = await createHarness();
    await h.seed.pincodeCentres([
      {
        pinCode: "411001",
        latitude: 18.52,
        longitude: 73.86,
        district: "Pune",
        state: "Maharashtra",
        postOffices: 1,
      },
    ]);
    const verified = await h.seed.directoryListing({
      name: "Verified Paws",
      pinCode: "411001",
    });
    for (const status of [
      "pending_verification",
      "rejected",
      "suspended",
      "withdrawn",
    ] as const) {
      await h.seed.directoryListing({
        name: `${status} Paws`,
        status,
        pinCode: "411001",
      });
    }
    const member = await h.signIn(await h.seed.member());
    const staff = await signedInStaff(h);

    for (const who of [h.visitor(), member, staff]) {
      const result = await h.as(who).searchListings({ pin: "411001" });
      expect(result.ok && result.results.map((r) => r.listing.slug)).toEqual([
        verified.slug,
      ]);
    }
  });

  it("shows each result's public details only: services, place and the contacts it chose", async () => {
    const h = await createHarness();
    await h.seed.pincodeCentres([
      {
        pinCode: "411001",
        latitude: 18.52,
        longitude: 73.86,
        district: "Pune",
        state: "Maharashtra",
        postOffices: 1,
      },
    ]);
    const { slug, owner, listingId } = await h.seed.directoryListing({
      name: "Shown Paws",
      pinCode: "411001",
      services: ["rescue", "ambulance"],
    });

    const result = await h.as(h.visitor()).searchListings({ pin: "411001" });

    expect(result.ok && result.results).toEqual([
      {
        listing: {
          slug,
          type: "ngo",
          name: "Shown Paws",
          description: expect.any(String),
          services: ["rescue", "ambulance"],
          city: "Pune",
          state: "Maharashtra",
          pinCode: "411001",
          contact: {
            phone: expect.stringMatching(/^\+91/),
            email: expect.stringContaining("@example.test"),
          },
        },
        distanceMetres: 0,
        distance: { kind: "under", km: 1 },
      },
    ]);
    const shown = JSON.stringify(result);
    expect(shown).not.toContain("Seed Lane");
    expect(shown).not.toContain(owner.id);
    expect(shown).not.toContain(listingId);
  });

  it("can't place a listing whose pin code has no known centre", async () => {
    const h = await createHarness();
    await h.seed.pincodeCentres([
      {
        pinCode: "411001",
        latitude: 18.52,
        longitude: 73.86,
        district: "Pune",
        state: "Maharashtra",
        postOffices: 1,
      },
    ]);
    await h.seed.directoryListing({ name: "Nowhere Paws", pinCode: "411002" });

    expect(
      await h.as(h.visitor()).searchListings({ pin: "411001", radius: "50" })
    ).toMatchObject({ ok: true, results: [] });
  });

  it("says when it doesn't know the pin code searched for", async () => {
    const h = await createHarness();
    await puneWorld(h);

    expect(await h.as(h.visitor()).searchListings({ pin: "799999" })).toEqual({
      ok: false,
      error: "unknown_pin_code",
    });
  });

  it("names every field at fault", async () => {
    const h = await createHarness();

    expect(
      await h
        .as(h.visitor())
        .searchListings({ pin: "12", service: "dancing", radius: "7" })
    ).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["pin", "service", "radius"],
      problems: { pin: "invalid", service: "invalid", radius: "invalid" },
    });
    expect(
      await h.as(h.visitor()).searchListings({ lat: "51.5", lng: "-0.13" })
    ).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["location"],
      problems: { location: "outside_india" },
    });
    expect(
      await h.as(h.visitor()).searchListings({
        q: "a".repeat(101),
        type: "clinic",
      })
    ).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["q", "type"],
      problems: { q: "invalid", type: "invalid" },
    });
  });

  it("stops at the result limit and says there are more", async () => {
    const h = await createHarness();
    await h.seed.pincodeCentres([
      {
        pinCode: "411001",
        latitude: 18.52,
        longitude: 73.86,
        district: "Pune",
        state: "Maharashtra",
        postOffices: 1,
      },
    ]);
    for (let n = 0; n < 51; n += 1) {
      await h.seed.directoryListing({ name: `Many Paws`, pinCode: "411001" });
    }

    const result = await h.as(h.visitor()).searchListings({ pin: "411001" });

    expect(result).toMatchObject({ ok: true, truncated: true });
    expect(result.ok && result.results).toHaveLength(50);
  });

  it("browses all verified listings alphabetically without a pin code, including unknown pin codes", async () => {
    const h = await createHarness();
    // No pincode_location rows seeded at all: 411002 and 560001 are absent.
    const zebra = await h.seed.directoryListing({
      name: "Zebra Shelter",
      pinCode: "411002",
      city: "Pune",
    });
    const alpha = await h.seed.directoryListing({
      name: "Alpha Rescues",
      pinCode: "560001",
      city: "Bengaluru",
      type: "independent_rescuer",
    });

    const result = await h.as(h.visitor()).searchListings({});

    expect(result).toMatchObject({
      ok: true,
      origin: null,
      query: null,
      type: null,
      service: null,
      truncated: false,
    });
    if (!result.ok) return;
    expect(result.results.map((r) => r.listing.slug)).toEqual([
      alpha.slug,
      zebra.slug,
    ]);
    expect(result.results.map((r) => r.distanceMetres)).toEqual([null, null]);
    expect(result.results.map((r) => r.distance)).toEqual([null, null]);
  });

  it("searches by name, city or state case-insensitively, including listings with unknown pin codes", async () => {
    const h = await createHarness();
    const bengaluru = await verifiedListing(h, {
      name: "Karuna Street Care",
      city: "Bengaluru",
      state: "Karnataka",
      pinCode: "560001",
      type: "ngo",
    });
    const kochi = await verifiedListing(h, {
      name: "Malabar Paws",
      city: "Kochi",
      state: "Kerala",
      pinCode: "682001",
      type: "shelter",
    });

    const byName = await h.as(h.visitor()).searchListings({ q: "karuna" });
    expect(byName).toMatchObject({ ok: true, origin: null, query: "karuna" });
    expect(byName.ok && byName.results.map((r) => r.listing.slug)).toEqual([
      bengaluru.slug,
    ]);

    const byCity = await h.as(h.visitor()).searchListings({ q: "KOCHI" });
    expect(byCity.ok && byCity.results.map((r) => r.listing.slug)).toEqual([
      kochi.slug,
    ]);

    const byState = await h.as(h.visitor()).searchListings({ q: "kArnAtAka" });
    expect(byState.ok && byState.results.map((r) => r.listing.slug)).toEqual([
      bengaluru.slug,
    ]);
  });

  it("treats LIKE wildcards and escape characters in q literally", async () => {
    const h = await createHarness();
    const percent = await h.seed.directoryListing({
      name: "100% Street Dogs",
      pinCode: "411002",
    });
    const underscore = await h.seed.directoryListing({
      name: "Care_Team Rescues",
      pinCode: "411003",
    });
    const backslash = await h.seed.directoryListing({
      name: "North\\South Shelter",
      pinCode: "411005",
    });
    await h.seed.directoryListing({
      name: "Ordinary Paws",
      pinCode: "411006",
    });

    const withPercent = await h.as(h.visitor()).searchListings({ q: "%" });
    expect(
      withPercent.ok && withPercent.results.map((r) => r.listing.slug)
    ).toEqual([percent.slug]);

    const withUnderscore = await h.as(h.visitor()).searchListings({ q: "_" });
    expect(
      withUnderscore.ok && withUnderscore.results.map((r) => r.listing.slug)
    ).toEqual([underscore.slug]);

    const withBackslash = await h.as(h.visitor()).searchListings({ q: "\\" });
    expect(
      withBackslash.ok && withBackslash.results.map((r) => r.listing.slug)
    ).toEqual([backslash.slug]);
  });

  it("filters by listing type alone and combined with q, service and pin code", async () => {
    const h = await createHarness();
    await h.seed.pincodeCentres([
      {
        pinCode: "411001",
        latitude: 18.52,
        longitude: 73.86,
        district: "Pune",
        state: "Maharashtra",
        postOffices: 1,
      },
    ]);
    const ngo = await h.seed.directoryListing({
      name: "Pune Paws NGO",
      type: "ngo",
      services: ["rescue", "adoption"],
      city: "Pune",
      pinCode: "411001",
    });
    const shelter = await h.seed.directoryListing({
      name: "Pune Safe Shelter",
      type: "shelter",
      services: ["shelter", "adoption"],
      city: "Pune",
      pinCode: "411001",
    });
    const unknownPinShelter = await h.seed.directoryListing({
      name: "Satara Safe Shelter",
      type: "shelter",
      services: ["shelter"],
      city: "Satara",
      pinCode: "415099",
    });

    const sheltersOnly = await h
      .as(h.visitor())
      .searchListings({ type: "shelter" });
    expect(sheltersOnly).toMatchObject({
      ok: true,
      origin: null,
      type: "shelter",
    });
    expect(
      sheltersOnly.ok && sheltersOnly.results.map((r) => r.listing.slug)
    ).toEqual([shelter.slug, unknownPinShelter.slug]);

    const sheltersInPune = await h
      .as(h.visitor())
      .searchListings({ type: "shelter", q: "Pune" });
    expect(
      sheltersInPune.ok && sheltersInPune.results.map((r) => r.listing.slug)
    ).toEqual([shelter.slug]);

    const sheltersWithAdoption = await h
      .as(h.visitor())
      .searchListings({ type: "shelter", service: "adoption" });
    expect(
      sheltersWithAdoption.ok &&
        sheltersWithAdoption.results.map((r) => r.listing.slug)
    ).toEqual([shelter.slug]);

    const ngosNearPin = await h
      .as(h.visitor())
      .searchListings({ pin: "411001", type: "ngo", q: "paws" });
    expect(ngosNearPin).toMatchObject({
      ok: true,
      origin: { kind: "pin", pinCode: "411001" },
      type: "ngo",
      query: "paws",
    });
    expect(
      ngosNearPin.ok && ngosNearPin.results.map((r) => r.listing.slug)
    ).toEqual([ngo.slug]);
  });

  it("never shows unverified listings or private details when browsing without a pin code", async () => {
    const h = await createHarness();
    const verified = await h.seed.directoryListing({
      name: "Visible Paws",
      pinCode: "411099",
    });
    for (const status of [
      "pending_verification",
      "rejected",
      "suspended",
      "withdrawn",
    ] as const) {
      await h.seed.directoryListing({
        name: `${status} Paws`,
        status,
        pinCode: "411099",
      });
    }
    const member = await h.signIn(await h.seed.member());
    const staff = await signedInStaff(h);

    for (const who of [h.visitor(), member, staff]) {
      const result = await h.as(who).searchListings({ q: "Paws" });
      expect(result.ok && result.results.map((r) => r.listing.slug)).toEqual([
        verified.slug,
      ]);
      const shown = JSON.stringify(result);
      expect(shown).not.toContain("Seed Lane");
      expect(shown).not.toContain(verified.owner.id);
      expect(shown).not.toContain(verified.listingId);
    }
  });

  it("truncates browse-all results at the limit", async () => {
    const h = await createHarness();
    for (let n = 0; n < 51; n += 1) {
      await h.seed.directoryListing({
        name: `Browse Paws ${String(n).padStart(2, "0")}`,
        pinCode: "411099",
      });
    }

    const result = await h.as(h.visitor()).searchListings({});

    expect(result).toMatchObject({ ok: true, origin: null, truncated: true });
    expect(result.ok && result.results).toHaveLength(50);
  });
});
