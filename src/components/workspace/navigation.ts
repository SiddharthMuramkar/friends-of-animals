import "server-only";

import type { Messages } from "@/i18n/messages";
import * as routes from "@/lib/app-routes";
import type { MyAccess } from "@/server/access";
import { decide, type Subject } from "@/server/access/domain/policy";
import { POLICY, type Action } from "@/server/access/policies";

export type LinkKey = keyof Messages["workspace"]["links"];
export type GroupKey = keyof Messages["workspace"]["groups"];

export type NavItem = {
  href: string;
  label: LinkKey;
  /** Home links should not be current on every subpage. */
  exact?: boolean;
  /** Other paths in the same feature, e.g. institution registrations. */
  activePaths?: string[];
};

export type NavGroup = { title: GroupKey; items: NavItem[] };

function item(href: string, label: LinkKey, exact?: boolean): NavItem {
  return { href, label, ...(exact ? { exact } : {}) };
}

const a = routes.APP_ROUTES;

export function memberNavigation(
  access: MyAccess,
  nonProduction: boolean
): NavGroup[] {
  const hasAdmin = access.dashboards.some((d) => d.area === "admin");
  const hasJudge = access.dashboards.some((d) => d.area === "judge");
  const hasInstitution = access.dashboards.some(
    (d) => d.area === "institution"
  );
  const institutionAdmin = access.grants.some(
    (g) => g.role === "institution_admin"
  );
  const {
    dashboard,
    accountInbox,
    accountConsents,
    accountSecurity,
    accountSessions,
    accountNotifications,
    accountFiles,
  } = a;
  return [
    {
      title: "overview",
      items: [
        item(dashboard, "dashboard", true),
        ...(hasAdmin ? [item(routes.ADMIN_HOME, "staff")] : []),
      ],
    },
    {
      title: "activity",
      items: [
        item(a.participant, "participation"),
        item(routes.PARTICIPANT_ENTRIES, "entries"),
        item(a.guardian, "children"),
        item(routes.MY_CERTIFICATES, "certificates"),
        item(routes.MY_ARTWORK, "artwork"),
        item(routes.DASHBOARD_INVITATIONS, "invitations"),
        item(routes.DASHBOARD_EVENTS, "events"),
        item(routes.DASHBOARD_SURVEYS, "surveys"),
      ],
    },
    {
      title: "community",
      items: [
        item(routes.DASHBOARD_COMMUNITY, "community"),
        item(routes.DASHBOARD_TIMELINE, "timeline"),
        item(routes.DASHBOARD_CLUBS, "clubs"),
        item(routes.DASHBOARD_AMBASSADORS, "ambassadors"),
        item(routes.DASHBOARD_VOLUNTEER, "volunteer"),
      ],
    },
    {
      title: "support",
      items: [
        item(routes.DASHBOARD_DONATIONS, "donations"),
        item(a.accountAuctions, "auctions"),
        item(routes.DASHBOARD_ADOPTIONS, "adoptions"),
      ],
    },
    {
      title: "workspaces",
      items: [
        ...(hasJudge ? [item(routes.JUDGE_DASHBOARD, "judge")] : []),
        ...(institutionAdmin
          ? [
              item(a.myInstitution, "institution", true),
              item(a.institutionCoordinators, "coordinators"),
            ]
          : [item(a.myInstitution, "institutionApplication", true)]),
        ...(hasInstitution
          ? [
              {
                ...item(a.institutionCompetitions, "institutionCompetitions"),
                activePaths: ["/institution/registrations"],
              },
              item(routes.INSTITUTION_CERTIFICATES, "institutionCertificates"),
              item(routes.INSTITUTION_ARTWORK, "institutionArtwork"),
            ]
          : []),
        // Someone who has registered a listing can manage it before first verification.
        item(routes.MY_LISTINGS, "organisation"),
      ],
    },
    {
      title: "account",
      items: [
        item(accountInbox, "inbox"),
        item(accountNotifications, "notifications"),
        item(accountConsents, "consents"),
        item(accountSecurity, "security"),
        item(accountSessions, "sessions"),
        item(routes.MY_PRIVACY_REQUESTS, "privacyRequests"),
        ...(nonProduction ? [item(accountFiles, "files")] : []),
      ],
    },
  ];
}

type AdminItem = NavItem & {
  actions: Action[];
  /** These list use cases explicitly include work from scoped grants. */
  scoped?: "competition" | "organisation";
  nonProduction?: boolean;
};

function admin(
  href: string,
  label: LinkKey,
  actions: Action[],
  options: Pick<
    AdminItem,
    "scoped" | "nonProduction" | "exact" | "activePaths"
  > = {}
): AdminItem {
  return { href, label, actions, ...options };
}

const ADMIN_GROUPS: { title: GroupKey; items: AdminItem[] }[] = [
  {
    title: "overview",
    items: [
      admin(routes.ADMIN_HOME, "adminHome", ["admin_home.view"], {
        exact: true,
        activePaths: ["/admin/queues"],
      }),
      admin(a.dashboard, "member", ["access.view-own"], { exact: true }),
    ],
  },
  {
    title: "competitions",
    items: [
      admin(
        a.adminCompetitions,
        "adminCompetitions",
        ["competition.list", "competition.cancel.read"],
        { scoped: "competition" }
      ),
      admin(
        routes.ADMIN_JUDGING_ROUNDS,
        "adminJudging",
        ["judging.round.read"],
        { scoped: "competition" }
      ),
      admin(routes.ADMIN_VERIFICATION, "adminVerification", [
        "verification.read",
      ]),
      admin(routes.ADMIN_ARTWORK, "adminArtwork", ["artwork.read"], {
        scoped: "competition",
      }),
      admin(
        routes.ADMIN_CERTIFICATES,
        "adminCertificates",
        ["certificates.list"],
        { scoped: "competition" }
      ),
    ],
  },
  {
    title: "programmes",
    items: [
      admin(a.adminInstitutions, "adminInstitutions", ["institution.list"]),
      admin(routes.ADMIN_DIRECTORY, "adminDirectory", ["directory.review"]),
      admin(
        routes.ADMIN_ADOPTIONS,
        "adminAdoptions",
        ["adoption.application.review"],
        { scoped: "organisation" }
      ),
      admin(routes.ADMIN_COMMUNITY_MEMBERS, "adminCommunity", [
        "community.members.list",
      ]),
      admin(routes.ADMIN_CLUBS, "adminClubs", ["club.review"]),
      admin(routes.ADMIN_AMBASSADORS, "adminAmbassadors", [
        "ambassador.review",
      ]),
      admin(routes.ADMIN_VOLUNTEERS, "adminVolunteers", ["volunteer.review"]),
      admin(routes.ADMIN_EVENTS, "adminEvents", ["event.admin"]),
    ],
  },
  {
    title: "content",
    items: [
      admin(a.adminCms, "adminCms", ["cms.read_drafts"]),
      admin(a.adminBlog, "adminBlog", ["cms.post.read_drafts"]),
      admin(a.adminGallery, "adminGallery", ["gallery.curate"]),
      admin(a.adminSocialExport, "adminSocialExport", ["social_export.manage"]),
      admin(a.adminInbox, "adminContactInbox", ["contact.inbox.view"]),
      admin(routes.ADMIN_CAMPAIGNS, "adminCampaigns", ["campaign.manage"]),
      admin(routes.ADMIN_SURVEYS, "adminSurveys", ["survey.manage"], {
        scoped: "competition",
      }),
      admin(a.adminTemplates, "adminTemplates", ["message_template.view"]),
    ],
  },
  {
    title: "finance",
    items: [
      admin(
        routes.ADMIN_PAYMENTS_REVIEW,
        "adminPayments",
        ["payments.review.read"],
        { activePaths: ["/admin/payments/batches"] }
      ),
      admin(routes.ADMIN_REFUNDS, "adminRefunds", ["refunds.read"]),
      admin(routes.ADMIN_LEDGER, "adminLedger", ["ledger.read"]),
      admin(routes.ADMIN_DONATIONS, "adminDonations", ["donation.read"]),
      admin(routes.ADMIN_AUCTIONS, "adminAuctions", ["auction.lot.admin"]),
    ],
  },
  {
    title: "governance",
    items: [
      admin(a.adminRoles, "adminRoles", ["user.search"]),
      admin(a.adminAudit, "adminAudit", ["audit.search"]),
      admin(a.adminSettings, "adminSettings", ["setting.view"]),
      admin(a.adminConsentDocuments, "adminConsentDocuments", [
        "consent_document.list_versions",
      ]),
      admin(a.adminConsentForms, "adminConsentForms", ["consent_form.read"], {
        nonProduction: true,
      }),
      admin(routes.ADMIN_PRIVACY, "adminPrivacy", ["privacy.inventory.view"]),
      admin(routes.ADMIN_PRIVACY_REQUESTS, "adminPrivacyRequests", [
        "privacy_request.queue",
      ]),
      admin(a.adminSafeguarding, "adminSafeguarding", ["safeguarding.list"]),
      admin(routes.ADMIN_BREACHES, "adminBreaches", ["breach.read"]),
      admin(
        routes.ADMIN_REPORTS,
        "adminReports",
        ["reports.competition.read"],
        { scoped: "competition" }
      ),
      admin(routes.ADMIN_OBJECTIVES, "adminObjectives", [
        "reports.objectives.read",
      ]),
      admin(routes.ADMIN_SOCIAL_METRICS, "adminSocialMetrics", [
        "reports.social.read",
      ]),
    ],
  },
];

/** Navigation is a hint, not an authorization boundary. Use the policy for
 * eligibility, matching the list use case's scope, but leave MFA and data
 * authorization to StaffGate and the per-page use cases. No admin wildcard. */
export function adminNavigation(
  userId: string,
  access: MyAccess,
  nonProduction: boolean
): NavGroup[] {
  const subject: Subject = { kind: "user", userId, grants: access.grants };
  const mayOpen = (link: AdminItem) =>
    (!link.nonProduction || nonProduction) &&
    link.actions.some(
      (action) =>
        decide(POLICY, subject, action).allowed ||
        (link.scoped !== undefined &&
          access.grants.some(
            (grant) =>
              grant.scope.type === link.scoped &&
              decide(POLICY, subject, action, { scopes: [grant.scope] }).allowed
          ))
    );
  return [
    ...ADMIN_GROUPS.flatMap(({ title, items }) => {
      const visible = items
        .filter(mayOpen)
        .map(({ href, label, exact, activePaths }) => ({
          ...item(href, label, exact),
          ...(activePaths ? { activePaths } : {}),
        }));
      return visible.length ? [{ title, items: visible }] : [];
    }),
    {
      title: "account",
      items: [item(a.accountSessions, "sessions")],
    },
  ];
}
