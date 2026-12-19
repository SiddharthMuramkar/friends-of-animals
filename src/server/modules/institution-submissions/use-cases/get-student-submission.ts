// getStudentSubmission({ institutionId, reference, registrationNumber })
// one student's page on the coordinator's roster. The student (by
// name and registration number), their entry if there is one (its Entry
// ID, status, words, the live picture through a short-lived signed URL,
// and where the newest upload stands), and the upload the coordinator can
// make now (first, retry or replacement, in which disciplines), or why
// not. The upload itself goes through the entries module's use cases,
// which check all of it again.
//
// A registration number outside this institution registration, like a
// reference of another institution, finds nothing.
//
// Loads under plain Node: relative imports only, no "server-only".

import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../../access/can";
import {
  entry,
  entryFile,
  fileProcessing,
  participantProfile,
  registration,
} from "../../../db/schema";
import { invalidInput, type InvalidInput } from "../../../input";
import type { FileProcessingErrorCode } from "../../../ports/media";
import { sanitizeEssayBody, type EssayBody } from "../../../rich-text/essay";
import type { UseCaseContext } from "../../../use-cases";
import type { Discipline } from "../../competitions/domain/vocabulary";
import type { EntryFileStatus, EntryStatus } from "../../entries/domain/status";
import { decideUpload } from "../../entries/domain/submission";
import {
  submissionFacts,
  submissionWindows,
} from "../../entries/registration-facts";
import { formatOf, type EntryFormat } from "../../entries/rules";
import { canSubmitDiscipline } from "../../entries/capabilities";
import { moduleFileUrl } from "../../files/use-cases/delivery";
import { moduleDerivativeUrl } from "../../files/use-cases/derivative-url";
import { institutionResource } from "../../institutions/coordinators/policy";
import { latestVerification } from "../../verification/store";
import { submissionGate, type RosterHold } from "../domain/roster";
import { loadRegistrationScope } from "../registration-scope";

export type StudentSubmissionHold =
  | RosterHold
  | "entry_locked"
  | "discipline_not_offered";

export type StudentSubmission = {
  ok: true;
  reference: string;
  institutionName: string;
  competitionName: string;
  opensAt: Date | null;
  closesAt: Date | null;
  /** Minimum short edge (pixels) required for artwork images; 0 when disabled. */
  minArtworkShortEdgePx: number;
  student: {
    registrationId: string;
    name: string;
    registrationNumber: string;
  };
  entry: {
    id: string;
    correction: {
      reasonCode: string;
      reasonText: string | null;
      dueAt: Date;
    } | null;
    code: string;
    status: EntryStatus;
    title: string;
    description: string;
    statement: string | null;
    discipline: Discipline;
    submittedAt: Date | null;
    /** How the discipline's work is submitted: picture, video or essay. */
    format: EntryFormat;
    /** The live picture's large copy; null until one is live. */
    picture: { url: string; width: number; height: number } | null;
    /**
     * The live video's watchable copy and its poster; null until one
     * is live. The original is never served.
     */
    video: {
      url: string;
      posterUrl: string | null;
      width: number;
      height: number;
      durationMs: number | null;
    } | null;
    /** The live essay: typed text, or a PDF; null until one is live. */
    essay:
      | { kind: "text"; body: EssayBody; wordCount: number }
      | { kind: "document"; url: string }
      | null;
    /** Where the newest upload stands, unless it is the live one. */
    latestUpload: Extract<
      EntryFileStatus,
      "pending" | "processing" | "rejected" | "failed"
    > | null;
    /** Why the newest upload failed, when its media job said. */
    latestProblem: FileProcessingErrorCode | null;
  } | null;
  /** The upload the coordinator can make now; null when `hold` says why not. */
  upload: {
    mode: "submit" | "retry" | "replace";
    disciplines: Discipline[];
  } | null;
  hold: StudentSubmissionHold | null;
};

export type GetStudentSubmissionResult =
  | StudentSubmission
  | InvalidInput
  | { ok: false; error: "not_found" };

const studentInput = z.object({
  institutionId: z.uuid(),
  reference: z.string().max(40),
  registrationNumber: z
    .string()
    .trim()
    .max(40)
    .transform((value) => value.toUpperCase()),
});

const LATEST: Partial<
  Record<
    EntryFileStatus,
    NonNullable<StudentSubmission["entry"]>["latestUpload"]
  >
> = {
  pending: "pending",
  processing: "processing",
  rejected: "rejected",
  failed: "failed",
};

export async function getStudentSubmission(
  ctx: UseCaseContext,
  input: {
    institutionId: string;
    reference: string;
    registrationNumber: string;
  }
): Promise<GetStudentSubmissionResult> {
  const parsed = studentInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { institutionId, reference, registrationNumber } = parsed.data;
  await authorize(
    ctx,
    "institution_submissions.read",
    institutionResource(institutionId)
  );
  const scope = await loadRegistrationScope(ctx.db, {
    institutionId,
    reference,
  });
  if (!scope) return { ok: false, error: "not_found" };
  const [student] = await ctx.db
    .select({
      registrationId: registration.id,
      name: participantProfile.fullName,
      registrationNumber: registration.registrationNumber,
      status: registration.status,
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .where(
      and(
        eq(registration.institutionRegistrationId, scope.id),
        eq(registration.registrationNumber, registrationNumber)
      )
    );
  if (!student?.registrationNumber) return { ok: false, error: "not_found" };

  const newest = ctx.db
    .select({
      status: entryFile.status,
      problem: fileProcessing.errorCode,
    })
    .from(entryFile)
    .leftJoin(
      fileProcessing,
      eq(fileProcessing.fileAssetId, entryFile.fileAssetId)
    )
    .where(eq(entryFile.entryId, entry.id))
    .orderBy(desc(entryFile.attemptNumber))
    .limit(1)
    .as("newest");
  const [row] = await ctx.db
    .select({
      id: entry.id,
      code: entry.code,
      status: entry.status,
      title: entry.title,
      description: entry.description,
      statement: entry.statement,
      discipline: entry.discipline,
      submittedAt: entry.submittedAt,
      liveAssetId: entryFile.fileAssetId,
      liveKind: entryFile.kind,
      liveEssay: entryFile.essayBody,
      liveWordCount: entryFile.wordCount,
      newestStatus: newest.status,
      newestProblem: newest.problem,
    })
    .from(entry)
    .leftJoin(
      entryFile,
      and(eq(entryFile.entryId, entry.id), eq(entryFile.status, "live"))
    )
    .leftJoinLateral(newest, sql`true`)
    .where(eq(entry.registrationId, student.registrationId));
  const asset = row?.liveAssetId ?? null;
  const picture =
    asset && row?.liveKind === "image"
      ? await moduleDerivativeUrl(ctx, asset, "display_1600")
      : null;
  const copy =
    asset && row?.liveKind === "video"
      ? await moduleDerivativeUrl(ctx, asset, "video_mp4")
      : null;
  const poster =
    copy && asset
      ? await moduleDerivativeUrl(ctx, asset, "video_poster")
      : null;
  const document =
    asset && row?.liveKind === "document"
      ? await moduleFileUrl(ctx, asset)
      : null;
  const essay: NonNullable<StudentSubmission["entry"]>["essay"] =
    row?.liveKind === "text" && row.liveEssay && row.liveWordCount
      ? {
          kind: "text",
          body: sanitizeEssayBody(row.liveEssay),
          wordCount: row.liveWordCount,
        }
      : document
        ? { kind: "document", url: document.url }
        : null;

  const window =
    (await submissionWindows(ctx.db, [scope.competition.id])).get(
      scope.competition.id
    ) ?? null;
  const now = ctx.clock.now();
  const latest =
    row?.status === "sent_back"
      ? await latestVerification(ctx.db, row.id)
      : null;
  const correction =
    latest?.reasonCode && latest.resubmissionDueAt
      ? {
          reasonCode: latest.reasonCode,
          reasonText: latest.reasonText,
          dueAt: latest.resubmissionDueAt,
        }
      : null;
  const gate = correction
    ? now < correction.dueAt
      ? "open"
      : "deadline_passed"
    : submissionGate(scope.competition.digitalScope, window, now);
  const offered = (
    row
      ? [row.discipline]
      : ((await submissionFacts(ctx.db, student.registrationId))?.competition
          .disciplines ?? [])
  ).filter((discipline) => canSubmitDiscipline(ctx, discipline));
  const decision =
    window && row
      ? decideUpload({
          entry: { status: row.status, files: [] },
          window,
          now,
          resubmissionDueAt: correction?.dueAt ?? null,
        })
      : null;
  const hold: StudentSubmissionHold | null =
    student.status !== "confirmed"
      ? "registration_not_confirmed"
      : gate !== "open"
        ? gate
        : decision && !decision.ok
          ? "entry_locked"
          : offered.length === 0
            ? "discipline_not_offered"
            : null;

  const minArtworkShortEdgePx = await ctx.settings.get(
    "entries.minArtworkShortEdgePx"
  );

  return {
    ok: true,
    reference: scope.reference,
    institutionName: scope.institutionName,
    competitionName: scope.competition.name,
    opensAt: window?.opensAt ?? null,
    closesAt: correction?.dueAt ?? window?.closesAt ?? null,
    minArtworkShortEdgePx,
    student: {
      registrationId: student.registrationId,
      name: student.name,
      registrationNumber: student.registrationNumber,
    },
    entry: row
      ? {
          id: row.id,
          correction,
          code: row.code,
          status: row.status,
          title: row.title,
          description: row.description,
          statement: row.statement,
          discipline: row.discipline,
          submittedAt: row.submittedAt,
          format: formatOf(row.discipline) ?? "image",
          picture: picture
            ? { url: picture.url, width: picture.width, height: picture.height }
            : null,
          video: copy
            ? {
                url: copy.url,
                posterUrl: poster?.url ?? null,
                width: copy.width,
                height: copy.height,
                durationMs: copy.durationMs,
              }
            : null,
          essay,
          latestUpload: row.newestStatus
            ? (LATEST[row.newestStatus] ?? null)
            : null,
          latestProblem:
            row.newestStatus === "failed"
              ? ((row.newestProblem as FileProcessingErrorCode | null) ?? null)
              : null,
        }
      : null,
    upload: hold
      ? null
      : {
          mode: !row
            ? "submit"
            : row.status === "rejected" || row.status === "failed"
              ? "retry"
              : "replace",
          disciplines: offered,
        },
    hold,
  };
}
