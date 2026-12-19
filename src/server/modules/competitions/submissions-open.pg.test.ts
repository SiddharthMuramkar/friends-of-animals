import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { competitionKeyDate } from "@/server/db/schema";
import { ENTRY_TEXT, PHOTO } from "@/server/modules/entries/testing";
import {
  adultForm,
  openToIndividuals,
} from "@/server/modules/participants/testing";
import { createPgWorld, type PgWorld } from "@/test/pg";

import { completeFields, seedPublishableTerms } from "./testing";

const VISITOR = {
  kind: "visitor",
  meta: { ip: "203.0.113.20", userAgent: "pg test" },
} as const;

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world.close();
});

function freshCode(): string {
  const letters = Array.from({ length: 5 }, () =>
    String.fromCharCode(65 + randomInt(26))
  ).join("");
  return `${letters}27`;
}

async function signedInManager() {
  const user = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(user, {
    role: "competition_manager",
    scope: { type: "global" },
  });
  await world.seed.authenticator(user);
  return world.signedIn(user, { secondFactor: true });
}

describe("submissions_open key date migration and Postgres round-trip", () => {
  it("adds submissions_open to competition_key_date_kind pgEnum and round-trips through competition create/publish/read/update", async () => {
    const enumRows = await world.sql<{ enumlabel: string }[]>`
      select e.enumlabel
        from pg_enum e
        join pg_type t on t.oid = e.enumtypid
       where t.typname = 'competition_key_date_kind'
       order by e.enumsortorder
    `;
    expect(enumRows.map((row) => row.enumlabel)).toEqual([
      "registration_opens",
      "submissions_open",
      "registration_closes",
      "submissions_close",
      "school_round_closes",
    ]);

    const manager = await signedInManager();
    const app = world.as(manager);
    const code = freshCode();
    const baseFields = completeFields({
      code,
      name: `Open Date Check ${code}`,
      keyDates: {
        registration_opens: "2027-01-15T10:00",
        registration_closes: "2027-02-01T23:59",
        submissions_open: "2027-02-05T09:00",
        submissions_close: "2027-02-28T23:59",
        school_round_closes: "2027-03-10T18:00",
      },
    });

    const created = await app.createCompetition(baseFields);
    if (!created.ok) throw new Error(JSON.stringify(created));
    const competitionId = created.competition.id;
    const slug = created.competition.slug;

    // Seed fees + required consent docs using the shared test helper.
    await seedPublishableTerms(world, competitionId);

    const published = await app.publishCompetition({ competitionId });
    expect(published).toMatchObject({ ok: true });

    const storedRows = await world.db
      .select({
        kind: competitionKeyDate.kind,
        at: competitionKeyDate.at,
      })
      .from(competitionKeyDate)
      .where(
        and(
          eq(competitionKeyDate.competitionId, competitionId),
          eq(competitionKeyDate.kind, "submissions_open")
        )
      );
    expect(storedRows).toEqual([
      {
        kind: "submissions_open",
        at: new Date("2027-02-05T03:30:00.000Z"),
      },
    ]);

    const publicComp = await world
      .as(VISITOR)
      .getPublishedCompetition({ slug });
    expect(publicComp?.keyDates.map((d) => d.kind)).toEqual([
      "registration_opens",
      "registration_closes",
      "submissions_open",
      "submissions_close",
      "school_round_closes",
    ]);

    // Clearing optional submissions_open on a published competition succeeds.
    const { submissions_open: _removed, ...withoutSubmissionsOpen } =
      baseFields.keyDates;
    const updated = await app.updateCompetition({
      competitionId,
      ...baseFields,
      keyDates: withoutSubmissionsOpen,
    });
    expect(updated).toEqual({ ok: true, changed: true });

    const afterUpdate = await world
      .as(VISITOR)
      .getPublishedCompetition({ slug });
    expect(afterUpdate?.keyDates.map((d) => d.kind)).toEqual([
      "registration_opens",
      "registration_closes",
      "submissions_close",
      "school_round_closes",
    ]);
  });

  it("enforces submissions_open on real Postgres and falls back to registration_opens when unset", async () => {
    const startNow = world.clock.now();
    try {
      const code = freshCode();
      const comp = await openToIndividuals(world, {
        code,
        name: `Window Check ${code}`,
        fee: 0n,
        disciplines: ["drawing", "essay"],
      });

      const account = await world.seed.member({ email: world.uniqueEmail() });
      const actor = await world.signedIn(account);
      const app = world.as(actor);
      const registered = await app.registerAsIndividual(adultForm(comp));
      if (!registered.ok) throw new Error(registered.error);
      const paid = await app.payForMyRegistration({
        registrationId: registered.registrationId,
      });
      if (!paid.ok) throw new Error(paid.error);

      // Without submissions_open, uploads are allowed immediately after registration_opens.
      expect(
        await app.getEntryUploadOptions({
          registrationId: registered.registrationId,
        })
      ).toMatchObject({ ok: true });

      // Configure submissions_open 5 days from now.
      const submissionsOpenAt = new Date(
        startNow.getTime() + 5 * 24 * 60 * 60_000
      );
      await world.db.insert(competitionKeyDate).values({
        competitionId: comp.id,
        kind: "submissions_open",
        at: submissionsOpenAt,
      });

      expect(
        await app.getEntryUploadOptions({
          registrationId: registered.registrationId,
        })
      ).toEqual({
        ok: false,
        error: "submission_not_open",
        opensAt: submissionsOpenAt,
      });
      expect(
        await app.startEntryUpload({
          registrationId: registered.registrationId,
          discipline: "drawing",
          file: { name: "early.jpg", type: "image/jpeg", size: PHOTO.length },
        })
      ).toEqual({
        ok: false,
        error: "submission_not_open",
        opensAt: submissionsOpenAt,
      });
      expect(
        await app.submitEssayText({
          registrationId: registered.registrationId,
          discipline: "essay",
          ...ENTRY_TEXT,
          essay: "Too early to submit.",
        })
      ).toEqual({
        ok: false,
        error: "submission_not_open",
        opensAt: submissionsOpenAt,
      });

      // Advance clock to submissions_open: entry submission now succeeds.
      world.clock.set(submissionsOpenAt);
      const submitted = await app.submitEssayText({
        registrationId: registered.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "Now submissions are open.",
      });
      expect(submitted).toMatchObject({ ok: true, status: "submitted" });
    } finally {
      world.clock.set(startNow);
    }
  });
});
