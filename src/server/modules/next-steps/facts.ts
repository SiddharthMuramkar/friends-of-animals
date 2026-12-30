// The facts behind a person's next steps, each read through the use case
// that already answers for it, so its access rule holds here too. One part
// failing is logged and left out; the others still show.
//
// Loads under plain Node: relative imports only, no "server-only".

import { errorSummaryForLogs } from "../../errors";
import type { UseCaseContext } from "../../use-cases";
import { myAccess } from "../../access/my-access";
import { siteCapabilities } from "../assistant/site-capabilities";
import {
  listInstitutionCertificates,
  listMyCertificates,
} from "../certificates/read";
import { listPublishedCompetitions } from "../competitions/read-model";
import type { PublicCompetition } from "../competitions/public-view";
import { schoolDeclaration } from "../consent-forms/declaration";
import { listMyListings } from "../directory/queries";
import { listMyEntries } from "../entries/use-cases/list-my-entries";
import { listInstitutionSubmissions } from "../institution-submissions/use-cases/list-institution-submissions";
import { getMyInstitution } from "../institutions/queries";
import { invitationsUseCases } from "../invitations";
import { listMyRegistrations } from "../participants/list-my-registrations";
import {
  listCompetitionsForInstitution,
  type CompetitionForInstitution,
} from "../registration/list-competitions-for-institution";
import { listEnrolledStudents } from "../registration/list-enrolled-students";
import { listMyResults } from "../results/list-my-results";
import { publishedRelease } from "../results/read-published";
import { getSchoolRound } from "../school-round/use-cases/get-school-round";
import type {
  EnteredCompetition,
  NextStepFacts,
  SchoolFacts,
} from "./domain/next-steps";

/** Taking part, or looking after a child who does, is no role of its own. */
const TAKING_PART = new Set(["member", "participant", "guardian"]);

/** What `get` gives or, when it fails, `undefined` and its part's name logged. */
type Read = <T>(part: string, get: () => Promise<T>) => Promise<T | undefined>;

/** `complete` is false when some part couldn't be read. */
export async function readFacts(
  ctx: UseCaseContext
): Promise<{ facts: NextStepFacts; complete: boolean }> {
  let complete = true;
  const read: Read = async (part, get) => {
    try {
      return await get();
    } catch (error) {
      complete = false;
      console.error(
        `myNextSteps: ${part} failed: ${errorSummaryForLogs(error)}`
      );
      return undefined;
    }
  };
  const published = read("competitions", () => listPublishedCompetitions(ctx));
  const access = await read("access", () => myAccess(ctx));
  const [
    competitions,
    own,
    schools,
    registrations,
    entries,
    results,
    certificates,
    invitations,
    listings,
    capabilities,
  ] = await Promise.all([
    published,
    read("own school", () => getMyInstitution(ctx)),
    access &&
      Promise.all(
        [
          ...new Set(
            access.grants.flatMap(({ scope }) =>
              scope.type === "institution" ? [scope.id] : []
            )
          ),
        ].map((id) =>
          read("school", async () =>
            schoolFacts(ctx, read, id, await published)
          )
        )
      ),
    read("registrations", () => listMyRegistrations(ctx)),
    read("entries", () => listMyEntries(ctx)),
    read("results", () => listMyResults(ctx)),
    read("certificates", () => listMyCertificates(ctx)),
    read("invitations", () =>
      invitationsUseCases(ctx).myCompetitionInvitations()
    ),
    read("listings", () => listMyListings(ctx)),
    read("capabilities", () => siteCapabilities(ctx)),
  ]);
  const bySlug = new Map(competitions?.map((each) => [each.slug, each]));
  const entered = new Set(
    registrations?.map(({ competition }) => competition.slug)
  );
  const facts: NextStepFacts = {
    hasRole: access?.grants.some(({ role }) => !TAKING_PART.has(role)),
    ownSchool: own && (own.ok ? own.institution.status : null),
    schools: schools?.filter((each) => each !== undefined),
    // Without the entries, "send your entry" could name one already sent.
    registrations:
      entries &&
      registrations?.map((registration) => ({
        ...registration,
        entry: entries.find(
          (entry) => entry.registrationId === registration.registrationId
        ),
        competition: bySlug.get(registration.competition.slug),
      })),
    results: results?.map(({ competition, publishedAt }) => ({
      slug: competition.slug,
      publishedAt,
    })),
    certificates: certificates?.flatMap((each) =>
      each.downloadable ? [each.issuedAt] : []
    ),
    invitations: invitations?.filter(
      ({ actions, acceptedActions }) =>
        actions.length > 0 && acceptedActions.length === 0
    ).length,
    listings,
    toEnter:
      registrations &&
      competitions?.filter(
        ({ slug, participation }) =>
          participation !== "institutions" && !entered.has(slug)
      ),
    capabilities,
  };
  return { facts, complete };
}

async function schoolFacts(
  ctx: UseCaseContext,
  read: Read,
  institutionId: string,
  published: readonly PublicCompetition[] | undefined
): Promise<SchoolFacts> {
  const list = await listCompetitionsForInstitution(ctx, { institutionId });
  if (!list.ok) {
    return {
      institutionId,
      verified: false,
      openCompetitions: [],
      entered: [],
      certificates: [],
    };
  }
  const entered = await Promise.all(
    list.competitions.flatMap((each) =>
      each.registration && each.window !== "cancelled"
        ? [
            enteredFacts(
              ctx,
              read,
              {
                ...each,
                institutionId,
                reference: each.registration.reference,
              },
              published?.find(({ id }) => id === each.id)
            ),
          ]
        : []
    )
  );
  const certificates = entered.some(({ results }) => results)
    ? await read("school certificates", () =>
        listInstitutionCertificates(ctx, { institutionId })
      )
    : [];
  return {
    institutionId,
    verified: true,
    openCompetitions: list.competitions.filter(
      ({ window, registration }) => window === "open" && !registration
    ),
    entered,
    certificates: (certificates ?? []).flatMap((each) =>
      each.downloadable ? [each.issuedAt] : []
    ),
  };
}

/** Each part of one entered competition, read on its own. */
async function enteredFacts(
  ctx: UseCaseContext,
  read: Read,
  {
    id,
    slug,
    closesAt,
    institutionId,
    reference,
  }: CompetitionForInstitution & { institutionId: string; reference: string },
  published: PublicCompetition | undefined
): Promise<EnteredCompetition> {
  if (published?.status === "results_published") {
    const release = await read("school results", () =>
      publishedRelease(ctx.db, id)
    );
    return {
      reference,
      results: release && { slug, publishedAt: release.publishedAt },
    };
  }
  const input = { institutionId, reference };
  const [students, uploads, round] = await Promise.all([
    read("students", async () => {
      const list = await listEnrolledStudents(ctx, input);
      if (!list.ok) return undefined;
      const declaration = await schoolDeclaration(ctx, {
        institutionId,
        registrationId: list.registrationId,
      });
      return {
        open: list.enrolment === "open",
        closesAt,
        unconfirmed: list.counts.enrolled,
        confirmed: list.counts.confirmed,
        declarationDue:
          declaration.ok &&
          declaration.active &&
          declaration.document !== null &&
          declaration.declaredAt === null,
      };
    }),
    read("uploads", async () => {
      const roster = await listInstitutionSubmissions(ctx, input);
      return roster.ok
        ? {
            closesAt: roster.closesAt,
            missing: roster.counts.needingUpload,
            sentBack: roster.rows.filter(
              ({ status, action }) =>
                status === "sent_back" && action === "replace"
            ).length,
          }
        : undefined;
    }),
    read("school round", async () => {
      const found = await getSchoolRound(ctx, input);
      return found.ok && found.round.canEdit
        ? {
            closesAt:
              published?.keyDates.find(
                ({ kind }) => kind === "school_round_closes"
              )?.at ?? null,
          }
        : null;
    }),
  ]);
  return { reference, students, uploads, round };
}
