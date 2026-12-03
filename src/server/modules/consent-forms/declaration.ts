import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../../audit/record";
import { institutionRegistration } from "../../db/schema";
import { invalidInput } from "../../input";
import type { UseCaseContext } from "../../use-cases";
import { childRouteActive } from "../consent/child-route-settings";
import { SCHOOL_CHILD_ROUTE } from "../consent/domain/child-route-settings";
import { latestDocument } from "../consent/repository";
import {
  lockSchoolDeclarationVersion,
  SCHOOL_DECLARATION_PURPOSE,
} from "../consent/school-declaration-version";
import {
  authorizeSchool,
  canCollectSchoolConsent,
  schoolScopeInput,
} from "./scope";

const declareInput = schoolScopeInput.extend({ documentId: z.uuid() });

export async function schoolDeclaration(
  ctx: UseCaseContext,
  input: z.input<typeof schoolScopeInput>
) {
  const parsed = schoolScopeInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { school } = await authorizeSchool(
    ctx,
    ctx.db,
    "consent_form.declare",
    parsed.data
  );
  const document = await latestDocument(ctx.db, SCHOOL_DECLARATION_PURPOSE);
  const active =
    canCollectSchoolConsent(school) &&
    (await childRouteActive(ctx.db, ctx.appEnv, SCHOOL_CHILD_ROUTE));
  return {
    ok: true,
    active,
    document,
    declaredAt:
      document && school.participationDeclarationDocumentId === document.id
        ? school.participationDeclaredAt
        : null,
  } as const;
}

export async function declareParticipation(
  ctx: UseCaseContext,
  input: z.input<typeof declareInput>
) {
  const parsed = declareInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { registrationId, documentId } = parsed.data;
  return ctx.db.transaction(async (tx) => {
    const { userId, role, school } = await authorizeSchool(
      ctx,
      tx,
      "consent_form.declare",
      parsed.data,
      { lock: true }
    );
    if (!(await childRouteActive(tx, ctx.appEnv, SCHOOL_CHILD_ROUTE, "share")))
      return { ok: false, error: "unavailable" } as const;
    if (!canCollectSchoolConsent(school))
      return { ok: false, error: "not_found" } as const;
    await lockSchoolDeclarationVersion(tx, "read");
    const document = await latestDocument(tx, SCHOOL_DECLARATION_PURPOSE);
    if (!document)
      return { ok: false, error: "declaration_unpublished" } as const;
    if (document.id !== documentId)
      return { ok: false, error: "declaration_stale" } as const;
    if (
      school.participationDeclarationDocumentId === documentId &&
      school.participationDeclaredAt
    )
      return { ok: true, declaredAt: school.participationDeclaredAt } as const;
    const now = ctx.clock.now();
    await tx
      .update(institutionRegistration)
      .set({
        participationDeclaredAt: now,
        participationDeclarationDocumentId: document.id,
        participationDeclaredByUserId: userId,
        updatedAt: now,
      })
      .where(
        and(
          eq(institutionRegistration.id, registrationId),
          eq(institutionRegistration.institutionId, school.institutionId)
        )
      );
    await recordAudit(tx, ctx, {
      action: "consent_form.participation_declared",
      entity: { type: "institution_registration", id: registrationId },
      actorRole: role,
      before: school.participationDeclaredAt
        ? {
            declaredAt: school.participationDeclaredAt,
            documentId: school.participationDeclarationDocumentId,
          }
        : null,
      after: {
        declaredAt: now,
        documentId: document.id,
        version: document.version,
      },
    });
    return { ok: true, declaredAt: now } as const;
  });
}
