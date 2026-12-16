import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { AppDb } from "../../db/app-db";
import {
  competition,
  competitionAgeGroup,
  competitionConsentDocument,
  consentDocument,
  consentEvent,
  consentForm,
  entry,
  entryFile,
  fileAsset,
  fileDerivative,
  guardian,
  guardianLink,
  participantProfile,
  registration,
  resultAward,
  resultRelease,
  type GalleryItemRow,
} from "../../db/schema";
import type { UseCaseContext } from "../../use-cases";
import { publicUse } from "../consent";
import { childConsentsView } from "../consent/domain/child-consents";
import { currentConsent } from "../consent/domain/consent-state";
import {
  isCompetitionGuardianDocument,
  offeredPurposes,
  type CompetitionConsentSetup,
  type GuardianPurpose,
} from "../consent/domain/guardian-purposes";
import {
  nameParts,
  resolvePublicCredit,
  type PublicCredit,
} from "../consent/domain/public-credit";
import {
  decideSchoolRouteUse,
  isPublicPurpose,
  type CurrentConsent,
  type PublicPurpose,
} from "../consent/domain/public-use";
import { lockProfileSubject, lockUserSubject } from "../consent/repository";
import { derivativeKeyFor } from "../files/domain/media-work";
import { storagePrefixOf } from "../files/domain/storage-key";
import { childDateOfBirth } from "../guardians/child-view";
import { activeLinkOf, verifiedLink } from "../guardians/child-access";
import { isAdultAt } from "../participants/domain/age";
import {
  liveEntryStampSource,
  stampSourceAvailable,
  stampedImage,
} from "../stamping";
import { STAMP_SETTINGS } from "../stamping/domain/variants";
import { publishedRecognitionForEntry } from "../results/read-published";

type Context = Pick<UseCaseContext, "db" | "cipher">;
export async function entryFacts(db: AppDb, entryId: string) {
  const [row] = await db
    .select({
      entry,
      registration,
      profile: participantProfile,
      competition,
      category: competitionAgeGroup.label,
    })
    .from(entry)
    .innerJoin(registration, eq(entry.registrationId, registration.id))
    .innerJoin(
      participantProfile,
      eq(entry.participantProfileId, participantProfile.id)
    )
    .innerJoin(competition, eq(entry.competitionId, competition.id))
    .innerJoin(
      competitionAgeGroup,
      eq(registration.ageGroupId, competitionAgeGroup.id)
    )
    .where(eq(entry.id, entryId));
  return row ?? null;
}

export async function eligibleEntry(
  ctx: Context,
  entryId: string,
  lock = false
) {
  let facts = await entryFacts(ctx.db, entryId);
  if (lock && facts) {
    await lockProfileSubject(ctx.db, facts.profile.id);
    facts = await entryFacts(ctx.db, entryId);
  }
  if (
    !facts ||
    !["foa_verified", "not_shortlisted"].includes(facts.entry.status) ||
    !["enrolled", "confirmed"].includes(facts.registration.status) ||
    facts.competition.status === "cancelled"
  )
    return { eligible: false, reason: "entry_not_finished" } as const;
  const { profile, registration: reg } = facts;
  const minor = !isAdultAt(childDateOfBirth(ctx, profile).date, reg.createdAt);
  const userId =
    profile.ownerKind === "self" ? profile.ownerUserId : profile.loginUserId;
  const subjectId = minor ? profile.id : userId;
  if (!subjectId)
    return { eligible: false, reason: "no_public_display_consent" } as const;
  if (lock && !minor) await lockUserSubject(ctx.db, subjectId);
  const purposes = minor
    ? ([
        "participation",
        "public_display",
        "display_school",
        "display_city",
      ] as const)
    : (["public_display", "display_school", "display_city"] as const);
  const evidence = async () => {
    return ctx.db
      .select()
      .from(consentEvent)
      .where(
        and(
          eq(consentEvent.subjectType, minor ? "participant_profile" : "user"),
          eq(consentEvent.subjectId, subjectId),
          eq(consentEvent.competitionId, facts.competition.id),
          inArray(consentEvent.purpose, [...purposes])
        )
      )
      .orderBy(
        ...(minor
          ? [desc(consentEvent.id)]
          : [desc(consentEvent.occurredAt), desc(consentEvent.id)])
      );
  };
  const events = await evidence();
  if (
    minor &&
    events.find((e) => e.purpose === "participation")?.action === "withdrawn"
  )
    return { eligible: false, reason: "no_public_display_consent" } as const;
  const grant = events.find((e) => e.purpose === "public_display");
  if (!grant || grant.action !== "given")
    return { eligible: false, reason: "no_public_display_consent" } as const;
  const approved = async (event: typeof grant | undefined) => {
    if (!event || event.action !== "given") return false;
    if (!minor)
      return event.giverUserId === subjectId && event.method === "web_form";
    if (profile.ownerKind === "institution")
      return ["otp_link", "paper_form"].includes(event.method);
    if (event.method !== "web_form" || !event.giverUserId) return false;
    const [active] = await ctx.db
      .select({ id: guardianLink.id })
      .from(guardianLink)
      .innerJoin(guardian, eq(guardianLink.guardianId, guardian.id))
      .where(and(activeLinkOf(event.giverUserId, profile.id), verifiedLink()))
      .limit(1);
    return !!active;
  };
  const credit = await publicUse(ctx, {
    profileId: profile.id,
    competitionId: facts.competition.id,
    use: "gallery",
  });
  if (!credit || !(await approved(grant)))
    return { eligible: false, reason: "no_public_display_consent" } as const;
  if (
    credit.school &&
    !(await approved(events.find((e) => e.purpose === "display_school")))
  )
    delete credit.school;
  if (
    (credit.city || credit.country) &&
    !(await approved(events.find((e) => e.purpose === "display_city")))
  ) {
    delete credit.city;
    delete credit.country;
  }
  // A concurrent change between evidence and credit reads cannot combine an
  // old credit with a newer grant; refuse until the next consistent read.
  const latest = await evidence();
  if (
    purposes.some(
      (purpose) =>
        latest.find((e) => e.purpose === purpose)?.id !==
        events.find((e) => e.purpose === purpose)?.id
    )
  )
    return { eligible: false, reason: "no_public_display_consent" } as const;
  const fileId = await liveEntryStampSource(ctx.db, entryId);
  if (
    !fileId ||
    !(await stampSourceAvailable(ctx.db, { fileId, variant: "gallery" }))
  )
    return { eligible: false, reason: "no_safe_image" } as const;
  const [image, thumbnail, award] = await Promise.all([
    stampedImage(ctx, { fileId, variant: "gallery" }),
    stampedImage(ctx, { fileId, variant: "gallery_thumb" }),
    publishedRecognitionForEntry(ctx.db, entryId),
  ]);
  return {
    eligible: true,
    facts,
    consentEventId: grant.id,
    participationWithdrawalAt:
      latest.find(
        (event) =>
          event.purpose === "participation" && event.action === "withdrawn"
      )?.occurredAt ?? null,
    fileId,
    credit,
    image,
    thumbnail,
    award,
  } as const;
}

/** The one trusted source for downstream social export: caller still needs
 * its own social permission, stamp variant and resource authorization. */
export async function liveGallerySource(ctx: Context, item: GalleryItemRow) {
  if (item.status !== "published" || !item.reviewed) return null;
  const source = await eligibleEntry(ctx, item.entryId);
  if (!source.eligible) return null;
  // Restoring participation does not republish artwork before the worker retires it.
  if (
    source.participationWithdrawalAt &&
    (!item.publishedAt || item.publishedAt <= source.participationWithdrawalAt)
  )
    return null;
  return source.consentEventId === item.consentEventId &&
    source.fileId === item.fileId &&
    source.image &&
    source.thumbnail
    ? source
    : null;
}

export type LiveGallerySource = NonNullable<
  Awaited<ReturnType<typeof liveGallerySource>>
> & {
  image: NonNullable<Awaited<ReturnType<typeof stampedImage>>>;
  thumbnail: NonNullable<Awaited<ReturnType<typeof stampedImage>>>;
};

const GALLERY_CONSENT_PURPOSES = [
  "participation",
  "public_display",
  "display_school",
  "display_city",
] as const;

const ADULT_CONSENT_PURPOSES = [
  "public_display",
  "display_school",
  "display_city",
] as const;

const SCHOOL_GALLERY_PURPOSES: readonly PublicPurpose[] = [
  "public_display",
  "display_school",
  "display_city",
];

/**
 * Batched equivalent of `liveGallerySource` for public list projections.
 * Evaluates the exact same entry, consent, safeguarding, credit, stamp and
 * recognition rules in O(1) queries per batch rather than per item.
 */
export async function liveGallerySources(
  ctx: Context,
  items: readonly GalleryItemRow[]
): Promise<Map<string, LiveGallerySource>> {
  const candidates = items.filter(
    (item) => item.status === "published" && item.reviewed
  );
  if (candidates.length === 0) return new Map();

  const candidateEntryIds = [
    ...new Set(candidates.map((item) => item.entryId)),
  ];
  const factRows = await ctx.db
    .select({
      entry,
      registration,
      profile: participantProfile,
      competition,
      category: competitionAgeGroup.label,
    })
    .from(entry)
    .innerJoin(registration, eq(entry.registrationId, registration.id))
    .innerJoin(
      participantProfile,
      eq(entry.participantProfileId, participantProfile.id)
    )
    .innerJoin(competition, eq(entry.competitionId, competition.id))
    .innerJoin(
      competitionAgeGroup,
      eq(registration.ageGroupId, competitionAgeGroup.id)
    )
    .where(inArray(entry.id, candidateEntryIds));
  const factsByEntryId = new Map(factRows.map((row) => [row.entry.id, row]));

  type PreparedCandidate = {
    item: GalleryItemRow;
    facts: (typeof factRows)[number];
    minor: boolean;
    subjectType: "participant_profile" | "user";
    subjectId: string;
  };
  const prepared: PreparedCandidate[] = [];
  const competitionIds = new Set<string>();
  const minorProfileIds = new Set<string>();
  const minorCompetitionIds = new Set<string>();
  const guardianMinorProfileIds = new Set<string>();
  const adultUserIds = new Set<string>();
  const adultCompetitionIds = new Set<string>();

  for (const item of candidates) {
    const facts = factsByEntryId.get(item.entryId);
    if (
      !facts ||
      !["foa_verified", "not_shortlisted"].includes(facts.entry.status) ||
      !["enrolled", "confirmed"].includes(facts.registration.status) ||
      facts.competition.status === "cancelled" ||
      facts.registration.participantProfileId !== facts.profile.id ||
      facts.registration.competitionId !== facts.competition.id
    )
      continue;
    const { profile, registration: reg } = facts;
    const minor = !isAdultAt(
      childDateOfBirth(ctx, profile).date,
      reg.createdAt
    );
    const userId =
      profile.ownerKind === "self" ? profile.ownerUserId : profile.loginUserId;
    const subjectId = minor ? profile.id : userId;
    if (!subjectId) continue;

    prepared.push({
      item,
      facts,
      minor,
      subjectType: minor ? "participant_profile" : "user",
      subjectId,
    });
    competitionIds.add(facts.competition.id);
    if (minor) {
      minorProfileIds.add(profile.id);
      minorCompetitionIds.add(facts.competition.id);
      if (profile.ownerKind !== "institution")
        guardianMinorProfileIds.add(profile.id);
    } else {
      adultUserIds.add(subjectId);
      adultCompetitionIds.add(facts.competition.id);
    }
  }
  if (prepared.length === 0) return new Map();

  const consentClauses = [];
  if (minorProfileIds.size > 0) {
    consentClauses.push(
      and(
        eq(consentEvent.subjectType, "participant_profile"),
        inArray(consentEvent.subjectId, [...minorProfileIds]),
        inArray(consentEvent.competitionId, [...minorCompetitionIds]),
        inArray(consentEvent.purpose, [...GALLERY_CONSENT_PURPOSES])
      )
    );
  }
  if (adultUserIds.size > 0) {
    consentClauses.push(
      and(
        eq(consentEvent.subjectType, "user"),
        inArray(consentEvent.subjectId, [...adultUserIds]),
        inArray(consentEvent.competitionId, [...adultCompetitionIds]),
        inArray(consentEvent.purpose, [...ADULT_CONSENT_PURPOSES])
      )
    );
  }

  const [pinnedRows, consentRows, guardianLinkRows] = await Promise.all([
    ctx.db
      .select({
        competitionId: competitionConsentDocument.competitionId,
        purpose: competitionConsentDocument.purpose,
        id: consentDocument.id,
        version: consentDocument.version,
      })
      .from(competitionConsentDocument)
      .innerJoin(
        consentDocument,
        eq(consentDocument.id, competitionConsentDocument.consentDocumentId)
      )
      .where(
        inArray(competitionConsentDocument.competitionId, [...competitionIds])
      ),
    ctx.db
      .select({
        id: consentEvent.id,
        subjectType: consentEvent.subjectType,
        subjectId: consentEvent.subjectId,
        competitionId: consentEvent.competitionId,
        purpose: consentEvent.purpose,
        action: consentEvent.action,
        method: consentEvent.method,
        giverUserId: consentEvent.giverUserId,
        documentId: consentEvent.documentId,
        documentVersion: consentDocument.version,
        occurredAt: consentEvent.occurredAt,
        formStatus: consentForm.status,
        formUses: consentForm.uses,
        formDocuments: consentForm.documents,
      })
      .from(consentEvent)
      .leftJoin(
        consentDocument,
        eq(consentDocument.id, consentEvent.documentId)
      )
      .leftJoin(
        consentForm,
        and(
          eq(consentForm.id, consentEvent.consentFormId),
          eq(consentForm.participantProfileId, consentEvent.subjectId),
          eq(consentForm.competitionId, consentEvent.competitionId),
          eq(consentForm.reviewedByUserId, consentEvent.reviewerUserId)
        )
      )
      .where(
        consentClauses.length === 1 ? consentClauses[0] : or(...consentClauses)
      ),
    guardianMinorProfileIds.size > 0
      ? ctx.db
          .select({
            userId: guardian.userId,
            childId: guardianLink.participantProfileId,
          })
          .from(guardianLink)
          .innerJoin(guardian, eq(guardianLink.guardianId, guardian.id))
          .where(
            and(
              inArray(guardianLink.participantProfileId, [
                ...guardianMinorProfileIds,
              ]),
              verifiedLink()
            )
          )
      : Promise.resolve([]),
  ]);

  const pinnedByCompetition = new Map<
    string,
    CompetitionConsentSetup["attached"]
  >();
  for (const row of pinnedRows) {
    if (!isCompetitionGuardianDocument(row.purpose)) continue;
    const attached = pinnedByCompetition.get(row.competitionId) ?? {};
    attached[row.purpose] = { id: row.id, version: row.version };
    pinnedByCompetition.set(row.competitionId, attached);
  }

  const eventsByScope = new Map<string, (typeof consentRows)[number][]>();
  for (const row of consentRows) {
    const key = `${row.subjectType}/${row.subjectId}/${row.competitionId ?? ""}`;
    const list = eventsByScope.get(key);
    if (list) list.push(row);
    else eventsByScope.set(key, [row]);
  }
  for (const list of eventsByScope.values()) {
    const isProfile = list[0]?.subjectType === "participant_profile";
    list.sort((a, b) => {
      if (!isProfile) {
        const byTime = b.occurredAt.getTime() - a.occurredAt.getTime();
        if (byTime !== 0) return byTime;
      }
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    });
  }

  const verifiedGuardianLinks = new Set(
    guardianLinkRows.map((row) => `${row.userId}/${row.childId}`)
  );

  type ConsentedCandidate = PreparedCandidate & {
    consentEventId: string;
    participationWithdrawalAt: Date | null;
    credit: PublicCredit;
  };
  const consented: ConsentedCandidate[] = [];

  for (const candidate of prepared) {
    const { item, facts, minor, subjectType, subjectId } = candidate;
    const { profile, registration: reg, competition: comp } = facts;
    const events =
      eventsByScope.get(`${subjectType}/${subjectId}/${comp.id}`) ?? [];

    if (
      minor &&
      events.find((e) => e.purpose === "participation")?.action === "withdrawn"
    )
      continue;

    const participationWithdrawalAt = minor
      ? (events.find(
          (event) =>
            event.purpose === "participation" && event.action === "withdrawn"
        )?.occurredAt ?? null)
      : null;
    // Restoring participation does not republish artwork before the worker retires it.
    if (
      participationWithdrawalAt &&
      (!item.publishedAt || item.publishedAt <= participationWithdrawalAt)
    )
      continue;

    const grant = events.find((e) => e.purpose === "public_display");
    if (!grant || grant.action !== "given" || grant.id !== item.consentEventId)
      continue;

    const approved = (event: (typeof consentRows)[number] | undefined) => {
      if (!event || event.action !== "given") return false;
      if (!minor)
        return event.giverUserId === subjectId && event.method === "web_form";
      if (profile.ownerKind === "institution")
        return ["otp_link", "paper_form"].includes(event.method);
      if (event.method !== "web_form" || !event.giverUserId) return false;
      return verifiedGuardianLinks.has(`${event.giverUserId}/${profile.id}`);
    };
    if (!approved(grant)) continue;

    const setup: CompetitionConsentSetup = {
      publicDisplayAllowed: comp.publicDisplay,
      auctionAllowed: comp.auctionPermitted,
      attached: pinnedByCompetition.get(comp.id) ?? {},
    };
    const person = {
      ...nameParts(profile.fullName),
      fullName: profile.fullName,
      schoolName: profile.schoolName,
      city: profile.city,
      country: profile.country,
    };

    let credit: PublicCredit | null = null;
    if (!minor) {
      const offers = offeredPurposes(setup);
      const offer = offers.find(
        (choice) => choice.purpose === "public_display"
      );
      if (offer) {
        const state = currentConsent(
          events.filter(
            (event) =>
              event.purpose === "public_display" &&
              event.giverUserId === subjectId
          )
        );
        if (
          state.status === "given" &&
          state.documentId === offer.document.id
        ) {
          const given = new Set<GuardianPurpose>(["public_display"]);
          for (const extra of ["display_school", "display_city"] as const) {
            const extraOffer = offers.find(
              (choice) => choice.purpose === extra
            );
            if (!extraOffer) continue;
            const extraState = currentConsent(
              events.filter(
                (event) =>
                  event.purpose === extra && event.giverUserId === subjectId
              )
            );
            if (
              extraState.status === "given" &&
              extraState.documentId === extraOffer.document.id
            ) {
              given.add(extra);
            }
          }
          credit = resolvePublicCredit(
            { ...person, minor: false },
            "gallery",
            given
          );
        }
      }
    } else if (profile.ownerKind === "institution") {
      if (reg.route === "institution") {
        const offers = offeredPurposes(setup).flatMap(({ purpose, document }) =>
          isPublicPurpose(purpose) && SCHOOL_GALLERY_PURPOSES.includes(purpose)
            ? [{ purpose, id: document.id }]
            : []
        );
        const given = new Set<GuardianPurpose>();
        for (const { purpose, id } of offers) {
          const latest = events.find((event) => event.purpose === purpose);
          const consent: CurrentConsent =
            !latest ||
            latest.documentId !== id ||
            (latest.method === "paper_form" &&
              (latest.formStatus !== "accepted" ||
                !latest.formUses?.includes(purpose) ||
                latest.formDocuments?.[purpose]?.documentId !== id))
              ? { status: "never" }
              : { status: latest.action, method: latest.method };
          if (
            decideSchoolRouteUse({
              use: purpose,
              institutionDeclared: false,
              consent,
            }).allowed
          ) {
            given.add(purpose);
          }
        }
        credit = resolvePublicCredit(
          { ...person, minor: true },
          "gallery",
          given
        );
      }
    } else {
      const docEvents = events.filter(
        (event) => event.documentId !== null && event.documentVersion !== null
      );
      const view = childConsentsView({
        child: person,
        competitions: [
          {
            id: comp.id,
            title: comp.name,
            setup,
            minor: true,
          },
        ],
        states: (_, purpose) =>
          currentConsent(
            docEvents.filter((event) => event.purpose === purpose),
            "id"
          ),
        communicationsDocument: null,
      });
      credit = view.competitions[0]?.creditPreview.gallery ?? null;
    }

    if (!credit) continue;
    if (
      credit.school &&
      !approved(events.find((e) => e.purpose === "display_school"))
    )
      delete credit.school;
    if (
      (credit.city || credit.country) &&
      !approved(events.find((e) => e.purpose === "display_city"))
    ) {
      delete credit.city;
      delete credit.country;
    }

    consented.push({
      ...candidate,
      consentEventId: grant.id,
      participationWithdrawalAt,
      credit,
    });
  }
  if (consented.length === 0) return new Map();

  const consentedEntryIds = [
    ...new Set(consented.map((candidate) => candidate.item.entryId)),
  ];
  const consentedFileIds = [
    ...new Set(consented.map((candidate) => candidate.item.fileId)),
  ];

  const [liveFileRows, derivativeRows, awardRows] = await Promise.all([
    ctx.db
      .select({
        entryId: entryFile.entryId,
        fileId: entryFile.fileAssetId,
      })
      .from(entryFile)
      .where(
        and(
          inArray(entryFile.entryId, consentedEntryIds),
          eq(entryFile.kind, "image"),
          eq(entryFile.status, "live")
        )
      ),
    ctx.db
      .select({
        file: fileAsset,
        derivative: fileDerivative,
      })
      .from(fileDerivative)
      .innerJoin(fileAsset, eq(fileAsset.id, fileDerivative.fileAssetId))
      .where(
        and(
          inArray(fileDerivative.fileAssetId, consentedFileIds),
          eq(fileAsset.status, "clean"),
          eq(fileAsset.purpose, "entry_image"),
          eq(fileDerivative.bucket, fileAsset.bucket),
          inArray(fileDerivative.kind, [
            "display_1600",
            STAMP_SETTINGS.gallery.kind,
            STAMP_SETTINGS.gallery_thumb.kind,
          ])
        )
      ),
    ctx.db
      .select({
        entryId: resultAward.entryId,
        outcome: resultAward.outcome,
        awardBand: resultAward.awardBand,
      })
      .from(resultAward)
      .innerJoin(entry, eq(entry.id, resultAward.entryId))
      .innerJoin(
        resultRelease,
        and(
          eq(resultRelease.id, resultAward.releaseId),
          eq(resultRelease.competitionId, entry.competitionId)
        )
      )
      .innerJoin(competition, eq(competition.id, resultRelease.competitionId))
      .where(
        and(
          inArray(entry.id, consentedEntryIds),
          eq(resultRelease.status, "published"),
          eq(competition.status, "results_published")
        )
      ),
  ]);

  const liveFileByEntryId = new Map<string, string>();
  for (const row of liveFileRows) {
    if (row.fileId) liveFileByEntryId.set(row.entryId, row.fileId);
  }

  const derivativesByFileId = new Map<
    string,
    {
      file: (typeof derivativeRows)[number]["file"];
      byKind: Map<string, (typeof derivativeRows)[number]["derivative"]>;
    }
  >();
  for (const row of derivativeRows) {
    let bucket = derivativesByFileId.get(row.file.id);
    if (!bucket) {
      bucket = { file: row.file, byKind: new Map() };
      derivativesByFileId.set(row.file.id, bucket);
    }
    bucket.byKind.set(row.derivative.kind, row.derivative);
  }

  const awardByEntryId = new Map<
    string,
    Awaited<ReturnType<typeof publishedRecognitionForEntry>>
  >();
  for (const row of awardRows) {
    if (row.outcome === "none") continue;
    awardByEntryId.set(
      row.entryId,
      row.awardBand
        ? { kind: "band" as const, value: row.awardBand }
        : { kind: "outcome" as const, value: row.outcome }
    );
  }

  const result = new Map<string, LiveGallerySource>();
  for (const candidate of consented) {
    const { item, facts, consentEventId, participationWithdrawalAt, credit } =
      candidate;
    const liveFileId = liveFileByEntryId.get(item.entryId);
    if (!liveFileId || liveFileId !== item.fileId) continue;

    const bundle = derivativesByFileId.get(liveFileId);
    if (!bundle) continue;
    const prefix = storagePrefixOf(bundle.file);
    const display = bundle.byKind.get("display_1600");
    if (
      !display ||
      display.contentType !== "image/webp" ||
      !display.width ||
      !display.height ||
      display.storageKey !==
        derivativeKeyFor({ prefix, fileId: liveFileId, kind: "display_1600" })
    )
      continue;

    const validStamp = (variant: "gallery" | "gallery_thumb") => {
      const settings = STAMP_SETTINGS[variant];
      const copy = bundle.byKind.get(settings.kind);
      if (
        !copy ||
        copy.contentType !== settings.contentType ||
        !copy.width ||
        !copy.height ||
        copy.storageKey !==
          derivativeKeyFor({
            prefix,
            fileId: liveFileId,
            kind: settings.kind,
          })
      )
        return null;
      return {
        bucket: copy.bucket,
        key: copy.storageKey,
        contentType: copy.contentType,
        width: copy.width,
        height: copy.height,
        sizeBytes: copy.sizeBytes,
        sampleIllustration:
          bundle.file.scanResult === "generated_sample_illustration",
      };
    };

    const image = validStamp("gallery");
    const thumbnail = validStamp("gallery_thumb");
    if (!image || !thumbnail) continue;

    result.set(item.id, {
      eligible: true,
      facts,
      consentEventId,
      participationWithdrawalAt,
      fileId: liveFileId,
      credit,
      image,
      thumbnail,
      award: awardByEntryId.get(item.entryId) ?? null,
    });
  }
  return result;
}
