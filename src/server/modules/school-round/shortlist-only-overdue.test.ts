import { describe, expect, it } from "vitest";

import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import { createHarness } from "@/test/harness";

import {
  createdEntry,
  pastShortlistDeadline,
  putShortlistedEntry,
  shortlistOnlySchool,
} from "./testing";

const FILE = { name: "kites.jpg", type: "image/jpeg", size: 1000 };

describe("shortlist-only uploads while a school round is overdue", () => {
  it("allows creating a shortlisted entry while overdue and finalising late", async () => {
    const h = await createHarness();
    const school = await shortlistOnlySchool(h, { students: 2 });
    const coordinator = h.as(school.coordinator.actor);

    await pastShortlistDeadline(h);

    expect(await coordinator.getSchoolRound(school.ref)).toMatchObject({
      ok: true,
      round: { status: "overdue", canEdit: true },
    });

    const created = await coordinator.completeShortlistedEntry(
      await putShortlistedEntry(h, school, 1, { position: 1 })
    );
    expect(created).toMatchObject({ ok: true, status: "school_shortlisted" });
    await h.drain();

    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
    });
    expect(await coordinator.certifyConduct(school.ref)).toMatchObject({
      ok: true,
    });
    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });
  });

  it("refuses new shortlist-only uploads and live-entry replacements once closed on behalf", async () => {
    const h = await createHarness();
    const school = await shortlistOnlySchool(h, { students: 2 });
    const coordinator = h.as(school.coordinator.actor);

    await pastShortlistDeadline(h);
    await createdEntry(h, school, 1, { position: 1 });
    await h.drain();

    const view = await coordinator.getSchoolRound(school.ref);
    if (!view.ok) throw new Error(view.error);
    const manager = h.as(
      await signedInWith(h, managerOf(school.competition.id))
    );
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: school.competition.id,
        roundId: view.round.id,
        reason: "School requested FOA takeover after deadline",
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });

    expect(await coordinator.getSchoolRound(school.ref)).toMatchObject({
      ok: true,
      round: { status: "closed_on_behalf", canEdit: false },
    });

    // Unpicked student cannot be newly added after close on behalf.
    expect(
      await coordinator.startShortlistedEntry({
        ...school.ref,
        registrationId: school.registrationIds[1]!,
        discipline: "photography",
        file: FILE,
      })
    ).toEqual({ ok: false, error: "round_not_editable" });

    // Student 1's entry is already live and promoted (entry_locked).
    expect(
      await coordinator.startShortlistedEntry({
        ...school.ref,
        registrationId: school.registrationIds[0]!,
        discipline: "photography",
        file: FILE,
      })
    ).toEqual({ ok: false, error: "entry_locked" });
  });
});
