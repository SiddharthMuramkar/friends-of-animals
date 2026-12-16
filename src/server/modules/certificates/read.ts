import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { authorize, can } from "../../access/can";
import { grantsOf } from "../../access/grants";
import { recordAudit } from "../../audit/record";
import {
  certificate,
  competition,
  fileAsset,
  fileDerivative,
  guardian,
  guardianLink,
  institution,
  institutionRegistration,
  outbox,
  participantProfile,
  registration,
  user,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { StorageNotConfiguredError } from "../../ports/storage";
import { verifiedLink } from "../guardians/child-access";
import { institutionResource } from "../institutions/coordinators/policy";
import { lockLiveSession } from "../second-factor/session-factor";
import { publicUse } from "../consent";
import {
  firstNameAndInitial,
  nameParts,
} from "../consent/domain/public-credit";
import { takeFormAllowance } from "../public-forms/rate-limit";
import { normaliseCertificateNumber } from "./domain/number";
import { indianDateAt } from "../registration/domain/calendar-date";
import { queueCertificateRender } from "./issue";
import { readCertificateReadiness } from "./render";
import {
  PDF_SNAPSHOT_UNAVAILABLE,
  type CertificateWait,
} from "./domain/readiness";
import type { CertificateRenderStatus } from "./domain/status";
import { DomainError } from "../../errors";
import { STAMP_SETTINGS } from "../stamping/domain/variants";
const scope = (id: string) => ({
  scopes: [{ type: "competition" as const, id }],
});
const invalid = () => new DomainError("forbidden", "Certificate access denied");
const publicFields = {
  id: certificate.id,
  number: certificate.number,
  type: certificate.type,
  status: certificate.status,
  renderStatus: certificate.renderStatus,
  awardPosition: certificate.awardPosition,
  awardLabel: certificate.awardLabel,
  issuedAt: certificate.issuedAt,
  approvedMinutes: certificate.approvedMinutesSnapshot,
};
export async function listCertificateCompetitions(ctx: UseCaseContext) {
  const comps = await ctx.db
    .select({
      id: competition.id,
      name: competition.name,
      code: competition.code,
    })
    .from(competition)
    .orderBy(asc(competition.name));
  const visible = [];
  for (const comp of comps)
    if ((await can(ctx, "certificates.list", scope(comp.id))).allowed)
      visible.push(comp);
  if (!visible.length) await authorize(ctx, "certificates.list");
  return visible;
}
export async function listCertificates(
  ctx: UseCaseContext,
  {
    competitionId,
    renderStatus,
  }: { competitionId: string; renderStatus?: CertificateRenderStatus }
) {
  await authorize(ctx, "certificates.list", scope(competitionId));
  if (!z.uuid().safeParse(competitionId).success) return [];
  const correction = await can(
    ctx,
    "certificates.correct",
    scope(competitionId)
  );
  const canCorrect = correction.allowed || "secondFactor" in correction;
  const rows = await ctx.db
    .select({
      ...publicFields,
      recipientName: certificate.nameSnapshot,
      revokedReason: certificate.revokedReason,
    })
    .from(certificate)
    .where(
      and(
        eq(certificate.competitionId, competitionId),
        renderStatus ? eq(certificate.renderStatus, renderStatus) : undefined
      )
    )
    .orderBy(asc(certificate.number));
  return rows.map(({ recipientName, revokedReason, ...row }) => ({
    ...row,
    correction:
      canCorrect && row.status === "issued" ? { recipientName } : null,
    revokedReason: canCorrect ? revokedReason : null,
  }));
}
/**
 * Whether the competition has certificate PDFs still to be made and, if so,
 * why staff are still waiting. Read the media consumer's last
 * reported snapshot wait without asking it to render or exposing its config.
 */
export async function getCertificateReadiness(
  ctx: UseCaseContext,
  { competitionId }: { competitionId: string }
): Promise<{ pending: boolean; waits: CertificateWait[] }> {
  await authorize(ctx, "certificates.list", scope(competitionId));
  if (!z.uuid().safeParse(competitionId).success)
    return { pending: false, waits: [] };
  const [pending] = await ctx.db
    .select({
      snapshotUnavailable: sql<boolean>`${outbox.id} is not null`.as(
        "snapshot_unavailable"
      ),
    })
    .from(certificate)
    .leftJoin(
      outbox,
      and(
        eq(outbox.aggregateType, "certificate"),
        eq(outbox.aggregateId, certificate.id),
        eq(outbox.handler, "certificate.render"),
        eq(outbox.status, "pending"),
        eq(outbox.lastError, PDF_SNAPSHOT_UNAVAILABLE)
      )
    )
    .where(
      and(
        eq(certificate.competitionId, competitionId),
        eq(certificate.status, "issued"),
        eq(certificate.renderStatus, "pending")
      )
    )
    .orderBy(sql`snapshot_unavailable desc`)
    .limit(1);
  if (!pending) return { pending: false, waits: [] };
  const { readiness } = await readCertificateReadiness(ctx.db, {
    appEnv: ctx.appEnv,
    baseUrl: ctx.auth.baseUrl,
    ...ctx.certificateProcessing,
    snapshot: !pending.snapshotUnavailable,
  });
  return { pending: true, waits: readiness.ready ? [] : readiness.waits };
}
export async function listVolunteerCertificates(ctx: UseCaseContext) {
  await authorize(ctx, "certificates.list_volunteer");
  return ctx.db
    .select({ ...publicFields, recipientName: certificate.nameSnapshot })
    .from(certificate)
    .where(eq(certificate.type, "volunteer_service"))
    .orderBy(asc(certificate.number));
}
export async function retryCertificateRender(
  ctx: UseCaseContext,
  { certificateId }: { certificateId: string }
) {
  if (!z.uuid().safeParse(certificateId).success) throw invalid();
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(certificate)
      .where(eq(certificate.id, certificateId))
      .for("update");
    if (!row) throw invalid();
    const { role } = await authorize(
      { ...ctx, db: tx },
      row.type === "volunteer_service"
        ? "certificates.retry_volunteer_render"
        : "certificates.retry_render",
      row.competitionId ? scope(row.competitionId) : {}
    );
    if (row.status !== "issued" || row.renderStatus !== "failed")
      return { ok: false, error: "not_retryable" } as const;
    await tx
      .update(certificate)
      .set({ renderStatus: "pending", renderAttempts: 0 })
      .where(eq(certificate.id, row.id));
    await queueCertificateRender(tx, ctx.clock, row.id);
    await recordAudit(tx, ctx, {
      action: "certificate.render_retried",
      entity: { type: "certificate", id: row.id },
      before: { renderStatus: "failed" },
      after: { renderStatus: "pending" },
      actorRole: role,
    });
    return { ok: true } as const;
  });
}
/** Own adult/teen profile or a verified, still-active linked guardian. */
export async function ownedProfiles(ctx: Pick<UseCaseContext, "db" | "actor">) {
  if (ctx.actor.kind !== "user") return [];
  const uid = ctx.actor.userId;
  const own = await ctx.db
    .select({ id: participantProfile.id })
    .from(participantProfile)
    .where(
      or(
        and(
          eq(participantProfile.ownerKind, "self"),
          eq(participantProfile.ownerUserId, uid)
        ),
        eq(participantProfile.loginUserId, uid)
      )
    );
  const linked = await ctx.db
    .select({ id: guardianLink.participantProfileId })
    .from(guardianLink)
    .innerJoin(guardian, eq(guardian.id, guardianLink.guardianId))
    .where(and(eq(guardian.userId, uid), verifiedLink()));
  return [...new Set([...own, ...linked].map((r) => r.id))];
}
/** Predicate loads only a person's user-held and current profile-held
 * certificates. Keep missing and unrelated rows indistinguishable before
 * locking a byte-serving row, then recheck the same scope in its transaction. */
export async function certificateOwnershipFilter(
  ctx: Pick<UseCaseContext, "db" | "actor">
) {
  if (ctx.actor.kind !== "user") return sql`false`;
  const ids = await ownedProfiles(ctx);
  return or(
    eq(certificate.recipientUserId, ctx.actor.userId),
    ids.length ? inArray(certificate.participantProfileId, ids) : sql`false`
  )!;
}
/** The final ownership check used by both private download variants. */
export async function certificateOwner(
  ctx: Pick<UseCaseContext, "db" | "actor">,
  row: { participantProfileId: string | null; recipientUserId: string | null }
) {
  return ctx.actor.kind === "user" &&
    (row.recipientUserId === ctx.actor.userId ||
      (row.participantProfileId !== null &&
        (await ownedProfiles(ctx)).includes(row.participantProfileId)))
    ? ctx.actor.userId
    : undefined;
}
export async function listMyCertificates(ctx: UseCaseContext) {
  await authorize(ctx, "certificates.list_mine");
  const owned = await certificateOwnershipFilter(ctx);
  return ctx.db
    .select({
      ...publicFields,
      participantProfileId: certificate.participantProfileId,
      recipientName: certificate.nameSnapshot,
      competitionName: competition.name,
      pdfFileId: certificate.pdfFileId,
      stampId: fileDerivative.id,
    })
    .from(certificate)
    .leftJoin(competition, eq(competition.id, certificate.competitionId))
    .leftJoin(
      fileAsset,
      and(
        eq(fileAsset.id, certificate.pdfFileId),
        eq(fileAsset.status, "clean"),
        eq(fileAsset.purpose, "certificate_pdf")
      )
    )
    .leftJoin(
      fileDerivative,
      and(
        eq(fileDerivative.fileAssetId, fileAsset.id),
        eq(fileDerivative.kind, STAMP_SETTINGS.certificate_share.kind)
      )
    )
    .where(owned)
    .orderBy(asc(certificate.nameSnapshot), asc(certificate.number))
    .then((rows) =>
      rows.map(({ pdfFileId, stampId, ...row }) => ({
        ...row,
        downloadable:
          row.status === "issued" &&
          row.renderStatus === "rendered" &&
          pdfFileId !== null,
        shareReady:
          row.status === "issued" &&
          row.renderStatus === "rendered" &&
          pdfFileId !== null &&
          stampId !== null,
      }))
    );
}
async function institutionGrantIds(db: UseCaseContext["db"], userId: string) {
  const grants = await grantsOf(db, userId);
  return [
    ...new Set(
      grants.flatMap((g) =>
        (g.role === "institution_coordinator" ||
          g.role === "institution_admin") &&
        g.scope.type === "institution"
          ? [g.scope.id]
          : []
      )
    ),
  ];
}

export type ListInstitutionCertificatesInput = {
  institutionId?: string;
  reference?: string;
};

export async function listInstitutionCertificates(
  ctx: UseCaseContext,
  input: ListInstitutionCertificatesInput = {}
) {
  if (ctx.actor.kind !== "user") {
    await authorize(ctx, "certificates.list_institution");
    throw invalid();
  }
  if (
    input.institutionId !== undefined &&
    !z.uuid().safeParse(input.institutionId).success
  )
    throw invalid();
  const actor = ctx.actor;
  return ctx.db.transaction(async (tx) => {
    const txCtx = { ...ctx, db: tx };
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, actor.userId))
      .for("share");
    await lockLiveSession(tx, actor, ctx.clock);

    let candidateIds: string[];
    if (input.institutionId !== undefined) {
      await authorize(
        txCtx,
        "certificates.list_institution",
        institutionResource(input.institutionId)
      );
      candidateIds = [input.institutionId];
    } else {
      candidateIds = await institutionGrantIds(tx, actor.userId);
      if (!candidateIds.length) {
        await authorize(txCtx, "certificates.list_institution");
        throw invalid();
      }
    }

    const verifiedRows = await tx
      .select({ id: institution.id })
      .from(institution)
      .where(
        and(
          inArray(institution.id, candidateIds),
          eq(institution.status, "verified")
        )
      )
      .for("share");
    const verifiedIds = verifiedRows.map((row) => row.id);
    if (!verifiedIds.length) throw invalid();

    for (const institutionId of verifiedIds) {
      await authorize(
        txCtx,
        "certificates.list_institution",
        institutionResource(institutionId)
      );
    }

    const rows = await tx
      .select({
        id: certificate.id,
        institutionId: institution.id,
        institutionName: institution.name,
        institutionRegistrationId: institutionRegistration.id,
        registrationId: registration.id,
        competitionId: competition.id,
        competitionName: competition.name,
        competitionCode: competition.code,
        registrationRef: institutionRegistration.reference,
        studentName: certificate.nameSnapshot,
        number: certificate.number,
        type: certificate.type,
        awardPosition: certificate.awardPosition,
        awardLabel: certificate.awardLabel,
        issuedAt: certificate.issuedAt,
        renderStatus: certificate.renderStatus,
        fileId: fileAsset.id,
      })
      .from(certificate)
      .innerJoin(
        registration,
        and(
          eq(registration.id, certificate.registrationId),
          eq(
            registration.participantProfileId,
            certificate.participantProfileId
          ),
          eq(registration.competitionId, certificate.competitionId)
        )
      )
      .innerJoin(
        institutionRegistration,
        and(
          eq(
            institutionRegistration.id,
            registration.institutionRegistrationId
          ),
          eq(institutionRegistration.competitionId, registration.competitionId)
        )
      )
      .innerJoin(
        institution,
        eq(institution.id, institutionRegistration.institutionId)
      )
      .innerJoin(competition, eq(competition.id, certificate.competitionId))
      .leftJoin(
        fileAsset,
        and(
          eq(certificate.pdfFileId, fileAsset.id),
          eq(fileAsset.purpose, "certificate_pdf"),
          eq(fileAsset.status, "clean")
        )
      )
      .where(
        and(
          inArray(institutionRegistration.institutionId, verifiedIds),
          eq(institution.status, "verified"),
          eq(institutionRegistration.status, "active"),
          eq(registration.route, "institution"),
          eq(registration.status, "confirmed"),
          eq(certificate.status, "issued"),
          input.reference !== undefined
            ? eq(institutionRegistration.reference, input.reference)
            : undefined
        )
      )
      .orderBy(
        asc(institution.name),
        asc(competition.name),
        asc(institutionRegistration.reference),
        asc(certificate.nameSnapshot),
        asc(certificate.number)
      );

    return rows.map(({ fileId, ...row }) => ({
      ...row,
      downloadable: row.renderStatus === "rendered" && fileId !== null,
    }));
  });
}

export async function getCertificateDownloadUrl(
  ctx: UseCaseContext,
  { certificateId }: { certificateId: string }
) {
  // Missing IDs and unauthorized targets are indistinguishable, including staff.
  if (ctx.actor.kind !== "user" || !z.uuid().safeParse(certificateId).success)
    throw invalid();
  const actor = ctx.actor;
  return ctx.db.transaction(async (tx) => {
    const txCtx = { ...ctx, db: tx };
    const owned = await certificateOwnershipFilter(txCtx);
    let [row] = await tx
      .select()
      .from(certificate)
      .where(and(eq(certificate.id, certificateId), owned))
      .for("update");
    let actorRole: Awaited<ReturnType<typeof authorize>>["role"] = null;

    if (row) {
      const ownerId = await certificateOwner(txCtx, row);
      ({ role: actorRole } = await authorize(txCtx, "certificate.download", {
        ownerId,
      }));
    } else {
      await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, actor.userId))
        .for("share");
      await lockLiveSession(tx, actor, ctx.clock);
      const grantedIds = await institutionGrantIds(tx, actor.userId);
      const [match] = grantedIds.length
        ? await tx
            .select({
              institutionId: institutionRegistration.institutionId,
              institutionRegistrationId: institutionRegistration.id,
            })
            .from(certificate)
            .innerJoin(
              registration,
              and(
                eq(registration.id, certificate.registrationId),
                eq(
                  registration.participantProfileId,
                  certificate.participantProfileId
                ),
                eq(registration.competitionId, certificate.competitionId)
              )
            )
            .innerJoin(
              institutionRegistration,
              and(
                eq(
                  institutionRegistration.id,
                  registration.institutionRegistrationId
                ),
                eq(
                  institutionRegistration.competitionId,
                  registration.competitionId
                )
              )
            )
            .innerJoin(
              institution,
              eq(institution.id, institutionRegistration.institutionId)
            )
            .where(
              and(
                eq(certificate.id, certificateId),
                inArray(institutionRegistration.institutionId, grantedIds),
                eq(institution.status, "verified"),
                eq(institutionRegistration.status, "active"),
                eq(registration.route, "institution"),
                eq(registration.status, "confirmed")
              )
            )
        : [];
      if (!match) {
        await authorize(txCtx, "certificate.download", {});
        throw invalid();
      }
      const [lockedInstitution] = await tx
        .select({ status: institution.status })
        .from(institution)
        .where(eq(institution.id, match.institutionId))
        .for("share");
      const [lockedSchoolReg] = await tx
        .select({
          status: institutionRegistration.status,
          institutionId: institutionRegistration.institutionId,
          competitionId: institutionRegistration.competitionId,
        })
        .from(institutionRegistration)
        .where(eq(institutionRegistration.id, match.institutionRegistrationId))
        .for("share");
      if (
        lockedInstitution?.status !== "verified" ||
        lockedSchoolReg?.status !== "active" ||
        lockedSchoolReg.institutionId !== match.institutionId
      )
        throw invalid();
      ({ role: actorRole } = await authorize(
        txCtx,
        "certificate.download",
        institutionResource(match.institutionId)
      ));
      const [lockedCert] = await tx
        .select()
        .from(certificate)
        .where(eq(certificate.id, certificateId))
        .for("update");
      if (
        !lockedCert ||
        !lockedCert.registrationId ||
        !lockedCert.participantProfileId
      )
        throw invalid();
      const [verifiedReg] = await tx
        .select({ id: registration.id })
        .from(registration)
        .where(
          and(
            eq(registration.id, lockedCert.registrationId),
            eq(
              registration.institutionRegistrationId,
              match.institutionRegistrationId
            ),
            eq(
              registration.participantProfileId,
              lockedCert.participantProfileId
            ),
            eq(registration.competitionId, lockedSchoolReg.competitionId),
            eq(registration.route, "institution"),
            eq(registration.status, "confirmed")
          )
        );
      if (!verifiedReg) throw invalid();
      row = lockedCert;
    }

    if (
      !row ||
      row.status !== "issued" ||
      row.renderStatus !== "rendered" ||
      !row.pdfFileId
    )
      return { ok: false, error: "not_ready" } as const;
    const [file] = await tx
      .select()
      .from(fileAsset)
      .where(
        and(
          eq(fileAsset.id, row.pdfFileId),
          eq(fileAsset.purpose, "certificate_pdf"),
          eq(fileAsset.status, "clean")
        )
      );
    if (!file) return { ok: false, error: "not_ready" } as const;
    const { url } = await ctx.storage.presignGet({
      bucket: file.bucket,
      key: file.storageKey,
      expiresInSeconds: 300,
      contentType: "application/pdf",
      disposition: "attachment",
      filename: `${row.number}.pdf`,
    });
    await recordAudit(tx, ctx, {
      action: "certificate.downloaded",
      entity: { type: "certificate", id: row.id },
      before: null,
      after: null,
      actorRole,
    });
    return {
      ok: true,
      url,
      expiresAt: new Date(ctx.clock.now().getTime() + 300000),
    } as const;
  });
}

export async function certificatePdfResponse(
  resolve: () => Promise<
    | { ok: true; url: string; expiresAt: Date }
    | { ok: false; error: "not_ready" }
  >
): Promise<Response> {
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
  };
  try {
    const result = await resolve();
    return result.ok
      ? new Response(null, {
          status: 302,
          headers: { ...headers, Location: result.url },
        })
      : new Response(null, { status: 409, headers });
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden")
      return new Response(null, { status: 403, headers });
    if (error instanceof StorageNotConfiguredError)
      return new Response(null, { status: 503, headers });
    throw error;
  }
}
export async function verifyCertificate(
  ctx: UseCaseContext,
  { number: input }: { number: string }
) {
  await authorize(ctx, "certificates.verify");
  const allowance = await takeFormAllowance(ctx.db, {
    form: "certificate_verify",
    rules: [
      {
        scope: "ip",
        key: ctx.actor.kind === "system" ? "system" : ctx.actor.meta.ip,
        max: 30,
        windowMs: 60_000,
      },
    ],
    now: ctx.clock.now(),
    hash: ctx.blindIndex,
  });
  if (!allowance.ok)
    return {
      outcome: "rate_limited",
      retryAfterSeconds: allowance.retryAfterSeconds,
    } as const;
  const number = normaliseCertificateNumber(input);
  if (!number) return { outcome: "unknown" } as const;
  const [row] = await ctx.db
    .select({
      cert: certificate,
      competition: { code: competition.code, name: competition.name },
    })
    .from(certificate)
    .leftJoin(competition, eq(competition.id, certificate.competitionId))
    .where(eq(certificate.number, number));
  if (!row) return { outcome: "unknown" } as const;
  if (row.cert.status !== "issued")
    return { outcome: "revoked", number } as const;
  const credit =
    row.cert.competitionId && row.cert.participantProfileId
      ? await publicUse(ctx, {
          profileId: row.cert.participantProfileId,
          competitionId: row.cert.competitionId,
          use: "results",
        })
      : null;
  const snapshot = row.cert.nameSnapshot
    .normalize("NFC")
    .trim()
    .replace(/\s+/gu, " ");
  const { firstName, lastName } = nameParts(snapshot);
  const allowedCredit =
    credit &&
    (credit.name === snapshot ||
      credit.name === firstNameAndInitial(firstName, lastName))
      ? { name: credit.name }
      : null;
  return {
    outcome: "valid",
    number,
    type: row.cert.type,
    awardPosition: row.cert.awardPosition,
    awardLabel: row.cert.awardLabel,
    approvedMinutes: row.cert.approvedMinutesSnapshot,
    competition: row.competition,
    issuedOn: indianDateAt(row.cert.issuedAt),
    credit: allowedCredit,
  } as const;
}
