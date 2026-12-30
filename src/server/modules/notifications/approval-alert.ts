// Tells the staff who can approve a school or a directory listing that one
// is waiting: an inbox item with a link to its review page and, where email
// is set up, an email. Each names the organisation and nobody.
//
// It is the outbox handler approvals.alert_staff, so sign-up never waits for
// it or fails with it. Its words live in messages/en-IN/adminHome.json and
// not in message_route and message_template: rows there come by migration,
// and the site runs before its migration does. Those columns are plain text,
// so a key of its own needs no change to them.
//
// Loads under plain Node (the worker): relative imports only.

import { and, asc, eq, inArray } from "drizzle-orm";
import { createTranslator } from "next-intl";

import adminHomeMessages from "../../../../messages/en-IN/adminHome.json";
import {
  adminDirectoryListingPath,
  adminInstitutionPath,
} from "../../../lib/app-routes";
import type { AppDb } from "../../db/app-db";
import { directoryListing, institution, userRole } from "../../db/schema";
import { ownerNotSuspended } from "../../identity/suspension";
import type { Delivery, OutboxDeps } from "../../outbox/handlers";
import { emailSenderReady } from "../../ports/email-sender-for";
import { strangersLine } from "../assistant/domain/untrusted";
import { deliverToAccount, preferencesOf, recipientOf } from "./dispatch";
import type { MessageChannel } from "./domain/channels";
import { planDelivery } from "./domain/delivery-plan";
import { DEFAULT_LOCALE } from "./locale";

export const APPROVAL_ALERT = "approvals.waiting";

type ApprovalEvent = "institution.registered" | "directory.listing_submitted";

const t = createTranslator({
  locale: "en-IN",
  messages: adminHomeMessages,
  namespace: "adminHome.approvalAlert",
});

/**
 * Alerts every staff member who can decide. The delivery key makes it once
 * per submission and person, however often the outbox delivers the event.
 */
export async function alertApprovers(
  deps: OutboxDeps,
  delivery: Delivery<ApprovalEvent>
): Promise<void> {
  const waiting = await waitingFor(deps.db, delivery);
  // Decided, withdrawn or erased before the alert went.
  if (!waiting) return;
  const { baseUrl } = deps.auth;
  const channels: MessageChannel[] =
    baseUrl && (deps.emailReady ?? emailSenderReady(deps.appEnv))
      ? ["email", "in_app"]
      : ["in_app"];
  // Anyone with an account can type this name, so it never leads a message
  // from us, and nothing in it can be opened.
  const name = strangersLine(waiting.name, 120);
  const what = `${t(waiting.kind)} ${t("named", { name })}`;
  const values = {
    subject: t(`subject.${waiting.kind}`),
    body: what,
    email: t("email", {
      what,
      url: baseUrl ? new URL(waiting.path, baseUrl).href : "",
    }),
  };
  const template = (channel: MessageChannel, body: string) => ({
    id: APPROVAL_ALERT,
    key: APPROVAL_ALERT,
    channel,
    locale: DEFAULT_LOCALE,
    subject: "{{subject}}",
    body,
    variables: [],
    dltTemplateId: null,
    version: 1,
    updatedByUserId: null,
    updatedAt: delivery.occurredAt,
  });
  const failures: unknown[] = [];
  for (const userId of await approvers(deps.db)) {
    const recipient = await recipientOf(deps, userId);
    if (!recipient) continue;
    const failed = await deliverToAccount(
      deps,
      {
        delivery,
        route: {
          id: APPROVAL_ALERT,
          eventType: delivery.eventType,
          audience: "approvers",
          templateKey: APPROVAL_ALERT,
          channels,
          requiredByLaw: false,
          enabled: true,
          createdAt: delivery.occurredAt,
        },
        templates: {
          email: template("email", "{{email}}"),
          in_app: template("in_app", "{{body}}"),
        },
        recipient,
        values,
        link: waiting.path,
      },
      planDelivery({
        routeChannels: channels,
        requiredByLaw: false,
        preferences: await preferencesOf(deps.db, userId),
        // Work for a role they hold, not news they agreed to.
        messagesConsent: true,
        smsEnabled: false,
        smsTemplateRegistered: false,
        contact: { email: recipient.email !== null, verifiedPhone: false },
      })
    );
    failures.push(...failed.map(({ error }) => error));
  }
  // Everyone else has theirs; the outbox tries only the failed ones again.
  if (failures.length > 0) throw failures[0];
}

async function waitingFor(
  db: AppDb,
  { eventType, payload }: Delivery<ApprovalEvent>
): Promise<{
  kind: "institution" | "listing";
  name: string;
  path: string;
} | null> {
  if (eventType === "institution.registered") {
    const [row] = await db
      .select({ name: institution.name })
      .from(institution)
      .where(
        and(
          eq(institution.id, payload.institutionId),
          eq(institution.status, "pending_verification")
        )
      );
    return row
      ? {
          kind: "institution",
          name: row.name,
          path: adminInstitutionPath(payload.institutionId),
        }
      : null;
  }
  const [row] = await db
    .select({ name: directoryListing.name })
    .from(directoryListing)
    .where(
      and(
        eq(directoryListing.id, payload.listingId),
        eq(directoryListing.status, "pending_verification")
      )
    );
  return row
    ? {
        kind: "listing",
        name: row.name,
        path: adminDirectoryListingPath(payload.listingId),
      }
    : null;
}

/** Who holds a role that `institution.decide` and `directory.decide` allow. */
async function approvers(db: AppDb): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: userRole.userId })
    .from(userRole)
    .where(
      and(
        inArray(userRole.role, ["staff_admin", "super_admin"]),
        eq(userRole.scopeType, "global"),
        await ownerNotSuspended(db, userRole.userId)
      )
    )
    .orderBy(asc(userRole.userId));
  return rows.map(({ userId }) => userId);
}
