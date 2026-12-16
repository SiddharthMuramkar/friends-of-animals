// A shortlisted entry's upload or typed essay, for the school round module,
// inside its transaction with the round, the registration and the entry
// locked. Under shortlist-only scope the coordinator creates the entry in
// the school round: the first upload inserts it already
// `school_shortlisted`, with its Entry ID; a later one (after a failed file,
// or to replace the photo) supersedes any upload still being checked and
// waits to replace the live file, while the entry keeps its status. A typed
// essay has nothing to scan, so it is live immediately (superseding any
// in-flight or live file) and emits `entry.submitted` once on its first live
// file so the family receipt is sent once and never duplicated. No upload
// outcome moves the entry (it goes on to FOA by the school round's
// promotion).
//
// Loads under plain Node: relative imports only.

import { eq } from "drizzle-orm";

import type { Role } from "../../access/domain/roles";
import type { Actor } from "../../actor";
import type { AppDb } from "../../db/app-db";
import { entry, entryFile, type FileAssetRow } from "../../db/schema";
import { emit } from "../../outbox/emit";
import type { Clock } from "../../ports/clock";
import type { EssayBody } from "../../rich-text/essay";
import type { Discipline } from "../competitions/domain/vocabulary";
import { acceptPendingUpload } from "../files/use-cases/upload";
import type { EntryText } from "./domain/entry-text";
import type { UploadKind } from "./domain/upload-rules";
import type { SubmissionFacts } from "./registration-facts";
import {
  nextEntryRowId,
  recordFileMove,
  recordMove,
  supersedeEntryFiles,
  type LockedEntry,
} from "./store";
import { createEntry } from "./use-cases/complete-entry-upload";

const IN_FLIGHT = new Set(["pending", "processing"]);

/** Records the upload against the registration's shortlisted entry. */
export async function recordShortlistedUpload(
  tx: AppDb,
  ctx: { clock: Clock; actor: Actor },
  upload: {
    facts: SubmissionFacts;
    /** The registration's entry, locked; null for its first upload. */
    current: LockedEntry | null;
    discipline: Discipline;
    kind: UploadKind;
    file: FileAssetRow;
    text: EntryText;
    userId: string;
    actorRole: Role | null;
  }
): Promise<{ id: string; code: string }> {
  const now = ctx.clock.now();
  const { current } = upload;
  let row: { id: string; code: string };
  if (current) {
    row = { id: current.row.id, code: current.row.code };
    await supersedeEntryFiles(
      tx,
      ctx,
      current.files,
      current.files
        .filter((file) => IN_FLIGHT.has(file.status))
        .map((file) => file.id),
      upload.actorRole
    );
  } else {
    row = await createEntry(tx, now, {
      facts: upload.facts,
      discipline: upload.discipline,
      text: upload.text,
      userId: upload.userId,
      status: "school_shortlisted",
    });
  }

  const entryFileId = nextEntryRowId(now);
  await tx.insert(entryFile).values({
    id: entryFileId,
    entryId: row.id,
    attemptNumber: (current?.files.at(-1)?.attemptNumber ?? 0) + 1,
    kind: upload.kind,
    fileAssetId: upload.file.id,
    status: "pending",
    pendingText: current ? upload.text : null,
    uploadedByUserId: upload.userId,
    uploadCompletedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await recordFileMove(tx, ctx, {
    entryId: row.id,
    entryFileId,
    from: null,
    to: "pending",
    actorRole: upload.actorRole,
  });
  if (!current) {
    await recordMove(tx, ctx, {
      entryId: row.id,
      from: null,
      to: "school_shortlisted",
      trigger: "shortlisted_entry_created",
      entryFileId,
      actorRole: upload.actorRole,
    });
  }
  // The scan can see this upload only after its entry file commits.
  await acceptPendingUpload(tx, ctx.clock, upload.file);
  return row;
}

/**
 * Records a typed essay against the registration's shortlisted entry.
 * Because typed text needs no scan, its entry file is live at once and
 * replaces any in-flight or live file; `entry.submitted` fires once on
 * the entry's first live file so the family receipt is never duplicated.
 */
export async function recordShortlistedEssayText(
  tx: AppDb,
  ctx: { clock: Clock; actor: Actor },
  submission: {
    facts: SubmissionFacts;
    /** The registration's entry, locked; null for its first submission. */
    current: LockedEntry | null;
    discipline: Discipline;
    text: EntryText;
    body: EssayBody;
    wordCount: number;
    userId: string;
    actorRole: Role | null;
  }
): Promise<{ id: string; code: string }> {
  const now = ctx.clock.now();
  const { current } = submission;
  const firstLive = !current?.files.some((file) => file.becameLiveAt !== null);
  let row: { id: string; code: string };
  if (current) {
    row = { id: current.row.id, code: current.row.code };
    const dropped = current.files
      .filter((file) => IN_FLIGHT.has(file.status) || file.status === "live")
      .map((file) => file.id);
    await supersedeEntryFiles(
      tx,
      ctx,
      current.files,
      dropped,
      submission.actorRole
    );
    await tx
      .update(entry)
      .set({
        ...submission.text,
        updatedAt: now,
      })
      .where(eq(entry.id, row.id));
  } else {
    row = await createEntry(tx, now, {
      facts: submission.facts,
      discipline: submission.discipline,
      text: submission.text,
      userId: submission.userId,
      status: "school_shortlisted",
    });
  }

  const entryFileId = nextEntryRowId(now);
  await tx.insert(entryFile).values({
    id: entryFileId,
    entryId: row.id,
    attemptNumber: (current?.files.at(-1)?.attemptNumber ?? 0) + 1,
    kind: "text",
    fileAssetId: null,
    essayBody: submission.body,
    wordCount: submission.wordCount,
    status: "live",
    uploadedByUserId: submission.userId,
    uploadCompletedAt: now,
    becameLiveAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await recordFileMove(tx, ctx, {
    entryId: row.id,
    entryFileId,
    from: null,
    to: "live",
    actorRole: submission.actorRole,
  });
  if (!current) {
    await recordMove(tx, ctx, {
      entryId: row.id,
      from: null,
      to: "school_shortlisted",
      trigger: "shortlisted_entry_created",
      entryFileId,
      actorRole: submission.actorRole,
    });
  }
  if (firstLive) {
    await emit(tx, ctx.clock, {
      type: "entry.submitted",
      aggregate: { type: "entry", id: row.id },
      payload: {
        entryId: row.id,
        entryFileId,
        registrationId: submission.facts.registrationId,
      },
    });
  }
  return row;
}
