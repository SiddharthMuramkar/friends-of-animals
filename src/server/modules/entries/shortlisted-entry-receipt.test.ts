import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { entry, entryFile, inboxItem, outbox } from "@/server/db/schema";
import { guardianEmail } from "@/server/modules/payments/testing";
import {
  createdEntry,
  putShortlistedEntry,
  shortlistOnlySchool,
} from "@/server/modules/school-round/testing";
import { EICAR_TEST_BYTES } from "@/test/eicar";
import { createHarness, type Harness } from "@/test/harness";
import { readMediaFixture } from "@/test/media-fixtures";

import { applyEntryFileOutcome } from "./apply-file-outcome";
import { decideFileOutcome } from "./domain/submission";

async function submittedEvents(h: Harness, entryId: string) {
  const rows = await h.db
    .select({ eventId: outbox.eventId })
    .from(outbox)
    .where(
      and(
        eq(outbox.eventType, "entry.submitted"),
        eq(outbox.aggregateId, entryId)
      )
    );
  return [...new Set(rows.map((row) => row.eventId))];
}

describe("decideFileOutcome for shortlist-only entries", () => {
  it("emits entry.submitted once when a school_shortlisted entry gets its first live file", () => {
    expect(
      decideFileOutcome(
        {
          status: "school_shortlisted",
          files: [{ id: "a", status: "processing", becameLive: false }],
        },
        "a",
        "processed"
      )
    ).toEqual({
      applies: true,
      file: "live",
      entry: null,
      supersede: [],
      event: "entry.submitted",
    });

    expect(
      decideFileOutcome(
        {
          status: "school_shortlisted",
          files: [
            { id: "a", status: "failed", becameLive: false },
            { id: "b", status: "processing", becameLive: false },
          ],
        },
        "b",
        "processed"
      )
    ).toEqual({
      applies: true,
      file: "live",
      entry: null,
      supersede: [],
      event: "entry.submitted",
    });
  });

  it("treats later files on a school_shortlisted entry as replacements without re-emitting entry.submitted", () => {
    expect(
      decideFileOutcome(
        {
          status: "school_shortlisted",
          files: [
            { id: "a", status: "live", becameLive: true },
            { id: "b", status: "processing", becameLive: false },
          ],
        },
        "b",
        "processed"
      )
    ).toEqual({
      applies: true,
      file: "live",
      entry: null,
      supersede: ["a"],
      event: "entry.replacement_live",
    });

    expect(
      decideFileOutcome(
        {
          status: "school_shortlisted",
          files: [
            { id: "a", status: "superseded", becameLive: true },
            { id: "b", status: "processing", becameLive: false },
          ],
        },
        "b",
        "processed"
      )
    ).toEqual({
      applies: true,
      file: "live",
      entry: null,
      supersede: [],
      event: "entry.replacement_live",
    });

    expect(
      decideFileOutcome(
        {
          status: "school_shortlisted",
          files: [{ id: "a", status: "live", becameLive: true }],
        },
        "a",
        "processed"
      )
    ).toEqual({ applies: false });
  });
});

describe("family receipt for shortlist-only uploads", () => {
  it("emits entry.submitted and emails the family contact once when the upload goes live, not on replacements or re-delivery", async () => {
    const h = await createHarness();
    const school = await shortlistOnlySchool(h, { students: 2 });
    const sentBefore = h.email.sent.length;
    const inboxBefore = await h.db.select().from(inboxItem);

    const created = await createdEntry(h, school, 1, { position: 1 });
    // Still pending scan/processing: no receipt yet.
    expect(await submittedEvents(h, created.entryId)).toEqual([]);
    expect(h.email.sent.slice(sentBefore)).toEqual([]);

    await h.drain();

    expect(await submittedEvents(h, created.entryId)).toHaveLength(1);
    const receipts = h.email.sent.slice(sentBefore);
    expect(receipts.map((mail) => mail.to)).toEqual([guardianEmail(1)]);
    expect(receipts[0]!.subject).toContain(created.code);
    expect(receipts[0]!.text).toContain(created.code);
    expect(receipts[0]!.text).toContain("Student A Rao");
    expect(receipts[0]!.text).toContain("Test School");
    // Minor's title is kept out of the family receipt.
    expect(receipts[0]!.text).not.toContain("Kites over the lake");
    expect(await h.db.select().from(inboxItem)).toEqual(inboxBefore);
    const [row] = await h.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, created.entryId));
    expect(row?.status).toBe("school_shortlisted");

    // Re-running the file outcome handler for the same asset does nothing.
    const [liveFile] = await h.db
      .select({ fileAssetId: entryFile.fileAssetId })
      .from(entryFile)
      .where(eq(entryFile.entryId, created.entryId));
    const afterFirst = h.email.sent.length;
    await applyEntryFileOutcome(h.deps, { fileId: liveFile!.fileAssetId! });
    await h.drain();
    expect(await submittedEvents(h, created.entryId)).toHaveLength(1);
    expect(h.email.sent.slice(afterFirst)).toEqual([]);

    // Replacing the live photo does not emit a second receipt.
    const replaced = await h
      .as(school.coordinator.actor)
      .completeShortlistedEntry(
        await putShortlistedEntry(h, school, 1, {
          bytes: readMediaFixture("rotatedJpeg"),
        })
      );
    expect(replaced).toMatchObject({ ok: true, entryCode: created.code });
    await h.drain();
    expect(await submittedEvents(h, created.entryId)).toHaveLength(1);
    expect(h.email.sent.slice(afterFirst)).toEqual([]);
  });

  it("sends no receipt for an infected or failed first upload, then sends it once when a retry goes live", async () => {
    const h = await createHarness();
    const school = await shortlistOnlySchool(h, { students: 2 });
    const sentBefore = h.email.sent.length;

    const infected = await createdEntry(h, school, 1, {
      bytes: EICAR_TEST_BYTES,
    });
    h.media.failNext(1, "media_decode_failed");
    const failed = await createdEntry(h, school, 2);
    await h.drain();

    expect(await submittedEvents(h, infected.entryId)).toEqual([]);
    expect(await submittedEvents(h, failed.entryId)).toEqual([]);
    expect(h.email.sent.slice(sentBefore)).toEqual([]);

    for (const student of [1, 2] as const) {
      expect(
        await h
          .as(school.coordinator.actor)
          .completeShortlistedEntry(
            await putShortlistedEntry(h, school, student)
          )
      ).toMatchObject({ ok: true });
    }
    await h.drain();

    expect(await submittedEvents(h, infected.entryId)).toHaveLength(1);
    expect(await submittedEvents(h, failed.entryId)).toHaveLength(1);
    const receipts = h.email.sent.slice(sentBefore);
    expect(receipts.map((mail) => mail.to).sort()).toEqual([
      guardianEmail(1),
      guardianEmail(2),
    ]);
  });

  it("still emits entry.submitted once when the first upload finishes after the round is finalised", async () => {
    const h = await createHarness();
    const school = await shortlistOnlySchool(h, { students: 1 });
    const coordinator = h.as(school.coordinator.actor);
    const created = await createdEntry(h, school, 1);

    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "Art teacher" }],
    });
    const certified = await coordinator.certifyConduct(school.ref);
    if (!certified.ok) throw new Error(JSON.stringify(certified));
    const sentBefore = h.email.sent.length;
    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1 });

    await h.drain();

    expect(await submittedEvents(h, created.entryId)).toHaveLength(1);
    const subjects = h.email.sent
      .slice(sentBefore)
      .filter((mail) => mail.to === guardianEmail(1))
      .map((mail) => mail.subject);
    expect(subjects).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`Entry ${created.code} received`),
        expect.stringContaining(`Entry ${created.code} shortlisted`),
      ])
    );
    expect(subjects).toHaveLength(2);
    const [row] = await h.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, created.entryId));
    expect(row?.status).toBe("submitted_to_foa");
  });
});
