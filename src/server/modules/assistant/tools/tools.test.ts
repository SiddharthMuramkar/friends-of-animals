import { beforeEach, describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import type { Actor } from "@/server/actor";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { verifiedListing } from "@/server/modules/directory/testing";
import { confirmedAdult } from "@/server/modules/entries/testing";
import { schoolWithStudents } from "@/server/modules/payments/testing";
import { registeredSchool } from "@/server/modules/registration/testing";
import { seedInstitution } from "@/test/institutions";
import { createHarness, type Harness } from "@/test/harness";

import { ask, useTool } from "../testing";

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
  await h.settings.set("assistant.access", "everyone");
});

const member = async (): Promise<Actor> => h.signIn(await h.seed.member());

describe("myStatus", () => {
  it("says how far a school is, in counts and plain words", async () => {
    const school = await schoolWithStudents(h, { students: 2 });
    await h.settings.set(SCHOOL_CHILD_ROUTE, true);

    const { result } = await useTool(h, school.coordinator.actor, "myStatus", {
      about: "school",
    });

    expect(result).toMatchObject({
      schools: [
        {
          school: "Test School",
          status: messages.institutions.status.verified,
          competitions: [
            {
              competition: "Paws on the Pavement",
              registration: "open",
              schoolIsEntered: true,
              page: expect.stringMatching(/^my-page-\d$/),
              studentsAdded: 2,
              studentsConfirmed: 0,
              addingStudents: "students can be added now",
              feesToPay: expect.stringMatching(/^₹.* for 2 students$/),
              schoolRound: "not started",
            },
          ],
        },
      ],
    });
  });

  it("tells someone with no school how to begin, and how they are doing themselves", async () => {
    const adult = await confirmedAdult(h);

    expect(
      (await useTool(h, adult.actor, "myStatus", { about: "school" })).result
    ).toMatchObject({ school: "none" });
    expect(
      (await useTool(h, adult.actor, "myStatus", { about: "taking_part" }))
        .result
    ).toMatchObject({
      registrations: [
        {
          for: "themselves",
          status: messages.registration.status.confirmed,
          canSendWorkNow: true,
        },
      ],
      entries: [],
      results: [],
    });
    expect(
      (await useTool(h, adult.actor, "myStatus", { about: "other" })).result
    ).toMatchObject({ isVolunteer: false, volunteerApplication: "none" });
  });
});

describe("showMe", () => {
  it("sends a teacher to their own school's page, and says why it can't", async () => {
    const school = await registeredSchool(h);
    const { actor } = school.coordinator;
    const add = () => useTool(h, actor, "showMe", { target: "student.add" });

    await h.settings.set(SCHOOL_CHILD_ROUTE, false);
    expect(await add()).toMatchObject({
      result: {
        shown: false,
        instead: "Adding students isn't open on this site yet.",
      },
      cards: [],
    });

    await h.settings.set(SCHOOL_CHILD_ROUTE, true);
    expect(await add()).toEqual({
      result: expect.objectContaining({ shown: true }),
      cards: [
        {
          kind: "show",
          target: "student.add",
          href: expect.stringContaining(school.reference),
        },
      ],
    });
    expect(
      await useTool(h, actor, "showMe", { target: "fees.open" })
    ).toMatchObject({
      result: {
        shown: false,
        instead: "No student is waiting for a fee or to be confirmed.",
      },
      cards: [],
    });
    expect(
      await useTool(h, actor, "showMe", { target: "competition.enter" })
    ).toMatchObject({ result: { shown: false }, cards: [] });
  });

  it("points at the button that confirms students in a free competition", async () => {
    const school = await schoolWithStudents(h, { feePaise: 0n });
    const { actor } = school.coordinator;
    expect(
      await useTool(h, actor, "showMe", { target: "fees.open" })
    ).toMatchObject({
      result: { shown: true },
      cards: [{ kind: "show", target: "fees.open" }],
    });
    expect(
      await useTool(h, actor, "myStatus", { about: "school" })
    ).toMatchObject({
      result: {
        schools: [
          {
            competitions: [
              {
                studentsConfirmed: 0,
                feesToPay:
                  "nothing, it is free, but 2 students still have to be confirmed on that page",
              },
            ],
          },
        ],
      },
    });
  });

  it("explains what comes first to someone who isn't that far", async () => {
    const newcomer = await member();
    expect(
      await useTool(h, newcomer, "showMe", { target: "student.add" })
    ).toMatchObject({
      result: { shown: false },
      cards: [],
    });
    expect(
      (await useTool(h, newcomer, "showMe", { target: "school.register" }))
        .cards
    ).toEqual([{ kind: "show", target: "school.register", href: "/schools" }]);
    expect(
      (await useTool(h, newcomer, "showMe", { target: "participant.register" }))
        .cards
    ).toEqual([]);

    const { admin } = await seedInstitution(h, {
      status: "pending_verification",
    });
    const waiting = await h.signIn(admin);
    expect(
      (await useTool(h, waiting, "showMe", { target: "competition.enter" }))
        .result
    ).toMatchObject({
      instead: expect.stringContaining("still checking their school"),
    });
  });

  it("refuses a control that isn't on the list", async () => {
    const { result, cards } = await useTool(h, await member(), "showMe", {
      target: "fees.pay",
    });
    expect(JSON.stringify(result)).toContain("Invalid input");
    expect(cards).toEqual([]);
  });
});

describe("findAnimalHelp", () => {
  it("lists checked helpers near a town, and offers their pages", async () => {
    const { slug } = await verifiedListing(h);
    h.assistantModel.script(
      { tools: [{ name: "findAnimalHelp", input: { place: "Pune" } }] },
      { text: `Call them.\n[page:/ngos/${slug}]\n[page:/ngos/somewhere-else]` }
    );
    const { answer } = await ask(h, await member(), "A dog is hurt in Pune");

    expect(answer.cards).toEqual([
      {
        kind: "page",
        href: `/ngos/${slug}`,
        label: expect.stringContaining("Paws Trust"),
      },
    ]);
  });

  it("says what to do when nobody is near, or the PIN code is unknown", async () => {
    const actor = await member();
    expect(
      (await useTool(h, actor, "findAnimalHelp", { place: "Leh" })).result
    ).toMatchObject({ found: [], note: expect.stringContaining("vet") });
    expect(
      (await useTool(h, actor, "findAnimalHelp", { place: "999999" })).result
    ).toMatchObject({
      found: [],
      note: expect.stringContaining("don't know this PIN code"),
    });
  });

  it("gives the State's own helpline, which an answer may then repeat", async () => {
    const actor = await member();
    h.assistantModel.script(
      {
        tools: [
          {
            name: "findAnimalHelp",
            input: { place: "Delhi", state: "delhi" },
          },
        ],
      },
      { text: "Call the Delhi Government line on 011-23967555, day or night." }
    );
    const { answer } = await ask(h, actor, "A dog is hurt in Delhi");
    expect(answer.text).toContain("011-23967555");

    const { result } = await useTool(h, actor, "findAnimalHelp", {
      place: "Pune",
      state: "maharashtra",
    });
    expect(result).toMatchObject({
      found: [],
      helplines: expect.arrayContaining([
        expect.objectContaining({ number: "1962", takes: "farm animals only" }),
      ]),
      note: expect.stringContaining("search the web"),
    });
  });
});

describe("competitions and searchSite", () => {
  it("gives dates in India, fees and who can take part", async () => {
    await schoolWithStudents(h, { students: 1 });
    const actor = await member();
    const { result } = await useTool(h, actor, "competitions", {});
    expect(result).toMatchObject({
      competitions: [
        {
          name: expect.any(String),
          page: expect.stringMatching(/^\/competitions\//),
          dates: expect.any(Object),
          fees: {
            "through a school or college": expect.stringMatching(
              /^₹[\d,]+ for each student$/
            ),
          },
        },
      ],
    });
    expect(
      (await useTool(h, actor, "competitions", { slug: "no-such-one" })).result
    ).toEqual({ problem: "No competition has that slug." });
  });

  it("finds what to do for a hurt animal on our own page", async () => {
    const { result } = await useTool(h, await member(), "searchSite", {
      query: "bird hurt by kite string",
    });
    expect(result).toMatchObject({
      found: expect.arrayContaining([
        expect.objectContaining({ page: "/awareness" }),
      ]),
    });
  });

  it("says so when nothing matches", async () => {
    const { result } = await useTool(h, await member(), "searchSite", {
      query: "zxqv",
    });
    expect(result).toMatchObject({
      found: [],
      note: expect.stringContaining("Nothing on this site matches"),
    });
  });
});

describe("webSearch", () => {
  it("searches three times at most for one question", async () => {
    const search = (query: string) => ({ name: "webSearch", input: { query } });
    h.assistantModel.script(
      { tools: ["one", "two", "three", "four"].map(search) },
      { text: "Okay." }
    );
    await ask(h, await member(), "Search a lot");

    expect(h.webSearch.queries).toEqual(["one", "two", "three"]);
    expect(h.assistantModel.calls[1]?.prompt).toContain(
      "You have searched three times"
    );
  });

  it("never sends a query that is only private", async () => {
    const { result } = await useTool(h, await member(), "webSearch", {
      query: "98765 43210",
    });
    expect(result).toEqual({
      problem: "Nothing public to search for was left.",
    });
    expect(h.webSearch.queries).toEqual([]);
  });

  it("carries on when the web can't be searched", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.webSearch.error = new Error("down");
    const { result } = await useTool(h, await member(), "webSearch", {
      query: "rabies vaccine",
    });
    expect(result).toMatchObject({
      problem: expect.stringContaining("can't be searched just now"),
    });
  });

  it("is gone without a key, and the model knows", async () => {
    h.deps.assistantWebSearch = null;
    await ask(h, await member(), "Search the web");

    const [call] = h.assistantModel.calls;
    expect(call?.tools.toSorted()).toEqual([
      "competitions",
      "findAnimalHelp",
      "myStatus",
      "searchSite",
      "showHelpCard",
      "showMe",
    ]);
    expect(call?.prompt).toContain("You can't search the web now");
  });
});

it("offers exactly seven tools, and none that writes", async () => {
  await ask(h, await member(), "Hello");
  expect(h.assistantModel.calls[0]?.tools.toSorted()).toEqual([
    "competitions",
    "findAnimalHelp",
    "myStatus",
    "searchSite",
    "showHelpCard",
    "showMe",
    "webSearch",
  ]);
});
