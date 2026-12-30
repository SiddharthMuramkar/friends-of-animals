// dispatchEvent(deps, delivery): the outbox handler notifications.dispatch.
// It sends what the event's enabled route rows name. Required breach
// notices use one scoped route and wait when that route is unavailable.
//
// For each route and each recipient its audience resolves to, it reads the
// recipient's contacts, channel choices and messages consent and the SMS
// switch, lets planDelivery (./domain/delivery-plan.ts) choose the
// channels, renders the template and sends. A recipient the audience
// limits to the inbox (a minor's own copy) gets the route's in-app
// channel only; one it says must be told nothing gets a suppressed row for
// each of the route's channels, with the audience's reason.
//
// - in-app: the inbox item and its delivery row in one transaction;
// - email and SMS: a delivery row first, then the port, then the row is
//   marked sent (or failed, and the error rethrown so the outbox retries).
//
// The delivery row's unique key (event, template, recipient, channel)
// makes each message go once however often the outbox delivers the event:
// a sent, suppressed or delivered in-app row is never done again. A worker
// that dies between the port call and marking the row sent sends that
// email or SMS again on the retry; the ports take no idempotency key yet.
//
// Its own thrown messages name ids only, never an address, a number or a
// name: the outbox keeps them for staff (src/server/outbox/handlers.ts).
//
// Loads under plain Node (the worker): relative imports only.

import { and, asc, eq, inArray, notExists, or, sql } from "drizzle-orm";

import {
  PRINCIPAL_NOTICE,
  PRINCIPAL_NOTICE_AUDIENCE,
  PRINCIPAL_NOTICE_CHANNELS,
  principalNoticeValues,
} from "../breaches/notice-message";
import { revalidateNoticeScope } from "../breaches/notice-scope";
import { recordPrincipalDelivery } from "../breaches/notify";
import { lockBreach } from "../breaches/record";
import { currentConsent } from "../consent/domain/consent-state";
import { subjectEvents } from "../consent/repository";
import type { AppDb } from "../../db/app-db";
import {
  breachNotification,
  INBOX_BODY_PURPOSE,
  INBOX_TITLE_PURPOSE,
  inboxItem,
  messageDelivery,
  messageRoute,
  messageTemplate,
  notificationPreference,
  user,
  type MessageRouteRow,
  type MessageTemplateRow,
} from "../../db/schema";
import type { Ciphertext, FieldCipher } from "../../crypto/field-cipher";
import { readStoredPhone } from "../../identity/stored-phone";
import { uuidv7 } from "../../ids";
import {
  EmailNotSentError,
  EmailTemplateNotAllowedError,
  oneLineSubject,
} from "../../ports/email";
import type { Delivery, OutboxDeps } from "../../outbox";
import {
  AUDIENCES,
  EVENT_VARIABLES,
  isAudienceKey,
  type AudienceMember,
} from "./audiences";
import type { MessageChannel } from "./domain/channels";
import {
  DEFAULT_PREFERENCES,
  planDelivery,
  type DeliveryPlan,
  type SuppressionReason,
} from "./domain/delivery-plan";
import { renderEmailHtml, renderTemplate } from "./domain/template";
import { DEFAULT_LOCALE } from "./locale";

type Templates = Partial<Record<MessageChannel, MessageTemplateRow>>;

type Recipient = {
  id: string;
  name: string;
  email: string | null;
  /**
   * The verified phone, still encrypted: it is decrypted only to send an
   * SMS, so a worker without field keys still sends email and in-app.
   */
  storedPhone: Ciphertext | null;
};

type InboxMessage = {
  delivery: Delivery;
  route: MessageRouteRow;
  templates: Templates;
  recipient: Pick<Recipient, "id">;
  values: Record<string, string>;
  /** A page on this site the inbox item opens. */
  link?: string;
};

export type Message = InboxMessage & { recipient: Recipient };

export async function dispatchEvent(
  deps: OutboxDeps,
  delivery: Delivery,
  templateKey?: string
): Promise<void> {
  if (delivery.eventType === PRINCIPAL_NOTICE) {
    await dispatchBreachNotice(deps, delivery);
    return;
  }
  const routes = await deps.db
    .select()
    .from(messageRoute)
    .where(
      and(
        eq(messageRoute.eventType, delivery.eventType),
        eq(messageRoute.enabled, true),
        templateKey ? eq(messageRoute.templateKey, templateKey) : undefined
      )
    )
    .orderBy(asc(messageRoute.templateKey), asc(messageRoute.audience));
  if (routes.length === 0) return;

  const smsEnabled = await deps.settings.get("sms.enabled");
  const eventValues = await (
    EVENT_VARIABLES[delivery.eventType].load as (
      db: AppDb,
      delivery: Delivery,
      cipher: FieldCipher
    ) => Promise<Record<string, string>>
  )(deps.db, delivery, deps.cipher);
  if (
    delivery.eventType === "auction.offer_opened" &&
    eventValues["offer.link"] &&
    deps.auth.baseUrl
  ) {
    eventValues["offer.link"] = new URL(
      eventValues["offer.link"],
      deps.auth.baseUrl
    ).href;
  }
  const failures: { deliveryId: string; error: unknown }[] = [];

  for (const route of routes) {
    if (!isAudienceKey(route.audience)) {
      throw new Error(`Route ${route.id} names an unknown audience`);
    }
    const templates = await templatesFor(deps.db, route.templateKey);
    if (!templates.email || !templates.in_app) {
      throw new Error(`Template ${route.templateKey} lacks email or in-app`);
    }
    const members: AudienceMember[] = await AUDIENCES[route.audience](
      deps.db,
      delivery,
      deps.cipher
    );
    for (const member of members) {
      const userId = typeof member === "string" ? member : member.userId;
      const recipient = await recipientOf(deps, userId);
      // An account erased since the event gets nothing.
      if (!recipient) continue;
      const message: Message = {
        delivery,
        route:
          typeof member === "object" && "channels" in member
            ? {
                ...route,
                channels: route.channels.filter(
                  (channel) => channel === "in_app"
                ),
              }
            : route,
        templates,
        recipient,
        values: { ...eventValues, "recipient.name": recipient.name },
      };
      if (typeof member === "object" && "suppressed" in member) {
        for (const channel of route.channels) {
          await recordSuppressed(deps, message, channel, member.suppressed);
        }
        continue;
      }
      failures.push(...(await sendMessage(deps, message, smsEnabled)));
    }
  }
  // The port's own error, as the outbox keeps it for staff (masked by
  // src/server/outbox/failure.ts); every failed row is retried with it.
  if (failures.length > 0) throw failures[0]!.error;
}

async function dispatchBreachNotice(
  deps: OutboxDeps,
  delivery: Delivery<typeof PRINCIPAL_NOTICE>
): Promise<void> {
  const failures: unknown[] = [];
  for (const channel of PRINCIPAL_NOTICE_CHANNELS) {
    try {
      const failure = await deliverBreachChannel(deps, delivery, channel);
      if (failure) failures.push(failure.error);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
}

/** Recheck one pending channel immediately before handing off its content. */
async function deliverBreachChannel(
  deps: OutboxDeps,
  delivery: Delivery<typeof PRINCIPAL_NOTICE>,
  channel: (typeof PRINCIPAL_NOTICE_CHANNELS)[number]
) {
  const { breachId, recipientUserId } = delivery.payload;
  return deps.db.transaction(async (tx) => {
    const breach = await lockBreach(tx, breachId);
    if (!breach) return;
    // An explicit resubmission opens a fresh event for a suppressed channel.
    // An older event can still run, but its own suppression stays final.
    const suppressedByEvent = tx
      .select({ id: messageDelivery.id })
      .from(messageDelivery)
      .where(
        and(
          eq(messageDelivery.eventId, delivery.eventId),
          eq(messageDelivery.templateKey, PRINCIPAL_NOTICE),
          eq(messageDelivery.userId, recipientUserId),
          eq(messageDelivery.channel, channel),
          eq(messageDelivery.status, "suppressed")
        )
      );
    const [notice] = await tx
      .select()
      .from(breachNotification)
      .where(
        and(
          eq(breachNotification.breachId, breachId),
          eq(breachNotification.recipientUserId, recipientUserId),
          eq(breachNotification.channel, channel),
          notExists(suppressedByEvent)
        )
      )
      .for("update");
    if (!notice || notice.sentAt || notice.suppressedAt) return;

    const [route] = await tx
      .select()
      .from(messageRoute)
      .where(
        and(
          eq(messageRoute.eventType, PRINCIPAL_NOTICE),
          eq(messageRoute.audience, PRINCIPAL_NOTICE_AUDIENCE),
          eq(messageRoute.templateKey, PRINCIPAL_NOTICE),
          eq(messageRoute.enabled, true),
          eq(messageRoute.requiredByLaw, true)
        )
      )
      .for("share");
    if (!route?.channels.includes(channel)) {
      throw new Error(`No enabled required breach notice route for ${channel}`);
    }
    const templates = await templatesFor(tx, route.templateKey);
    if (!templates[channel])
      throw new Error(`No breach notice template for ${channel}`);

    const channelDeps = { ...deps, db: tx };
    // Account writers lock the user before attaching a profile. Hold the
    // corresponding shared lock from eligibility checking through handoff.
    const recipient = await recipientOf(channelDeps, recipientUserId, {
      lock: true,
    });
    if (!recipient) return;
    const now = deps.clock.now();
    const scope = await revalidateNoticeScope(
      tx,
      deps,
      now,
      notice,
      recipientUserId
    );
    const message: Message = {
      delivery,
      route,
      templates,
      recipient,
      values: scope
        ? { ...principalNoticeValues(scope), "recipient.name": recipient.name }
        : {},
    };
    if (!scope || (channel === "email" && recipient.email === null)) {
      await recordSuppressed(
        channelDeps,
        message,
        channel,
        scope ? "no_contact" : "no_guardian",
        true
      );
      await tx
        .update(breachNotification)
        .set({
          guardianProfileIds: [],
          suppressedAt: now,
        })
        .where(eq(breachNotification.id, notice.id));
      return;
    }

    if (channel === "email") {
      const failure = await deliverByPort(channelDeps, message, channel);
      if (failure) return failure;
    } else {
      await deliverInApp(channelDeps, message);
    }
    const sentAt = deps.clock.now();
    await recordPrincipalDelivery(
      tx,
      deps.clock,
      breach,
      recipientUserId,
      sentAt
    );
    await tx
      .update(breachNotification)
      .set({
        recipientRole: scope.as,
        aboutCount: scope.aboutCount,
        guardianProfileIds: [],
        sentAt,
      })
      .where(eq(breachNotification.id, notice.id));
  });
}

async function templatesFor(db: AppDb, key: string): Promise<Templates> {
  const rows = await db
    .select()
    .from(messageTemplate)
    .where(
      and(
        eq(messageTemplate.key, key),
        eq(messageTemplate.locale, DEFAULT_LOCALE)
      )
    );
  return Object.fromEntries(rows.map((row) => [row.channel, row]));
}

export async function recipientOf(
  deps: OutboxDeps,
  userId: string,
  { lock = false } = {}
): Promise<Recipient | null> {
  const query = deps.db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      phoneCiphertext: user.phoneCiphertext,
      phoneVerified: user.phoneVerified,
    })
    .from(user)
    .where(eq(user.id, userId));
  const [row] = await (lock ? query.for("share") : query);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    storedPhone: row.phoneVerified ? row.phoneCiphertext : null,
  };
}

/** The user's channel choices, or the defaults while they made none. */
export async function preferencesOf(
  db: AppDb,
  userId: string
): Promise<{ email: boolean; sms: boolean }> {
  const [row] = await db
    .select({
      email: notificationPreference.email,
      sms: notificationPreference.sms,
    })
    .from(notificationPreference)
    .where(eq(notificationPreference.userId, userId));
  return row ?? { ...DEFAULT_PREFERENCES };
}

/**
 * Only a withdrawal stops messages: someone who never answered the
 * messages consent still gets their account's messages.
 */
async function messagesConsentOf(db: AppDb, userId: string) {
  const events = await subjectEvents(
    db,
    { type: "user", id: userId },
    "messages"
  );
  return currentConsent(events).status !== "withdrawn";
}

async function sendMessage(
  deps: OutboxDeps,
  message: Message,
  smsEnabled: boolean
): Promise<{ deliveryId: string; error: unknown }[]> {
  const { route, templates, recipient } = message;
  const plan: DeliveryPlan = planDelivery({
    routeChannels: route.channels,
    requiredByLaw: route.requiredByLaw,
    preferences: await preferencesOf(deps.db, recipient.id),
    messagesConsent: await messagesConsentOf(deps.db, recipient.id),
    smsEnabled,
    smsTemplateRegistered: Boolean(templates.sms?.dltTemplateId),
    contact: {
      email: recipient.email !== null,
      verifiedPhone: recipient.storedPhone !== null,
    },
  });

  return deliverToAccount(deps, message, plan);
}

/**
 * Sends one message to one account on the channels `plan` chose, and
 * records the ones it held back. For a sender that plans its own channels
 * on the consent its message rests on (campaigns). Returns the port
 * failures, each to be retried with its outbox delivery.
 */
export async function deliverToAccount(
  deps: OutboxDeps,
  message: Message,
  plan: DeliveryPlan
): Promise<{ deliveryId: string; error: unknown }[]> {
  for (const { channel, reason } of plan.suppressed) {
    await recordSuppressed(deps, message, channel, reason);
  }
  const failures: { deliveryId: string; error: unknown }[] = [];
  for (const channel of plan.deliver) {
    if (channel === "in_app") {
      await deliverInApp(deps, message);
      continue;
    }
    const failure = await deliverByPort(deps, message, channel, {
      suppressDisabledEmail: true,
    });
    if (failure) failures.push(failure);
  }
  return failures;
}

function deliveryKey(message: InboxMessage, channel: MessageChannel) {
  return {
    eventId: message.delivery.eventId,
    templateKey: message.route.templateKey,
    userId: message.recipient.id,
    channel,
  };
}

const ONCE_TARGET = [
  messageDelivery.eventId,
  messageDelivery.templateKey,
  messageDelivery.userId,
  messageDelivery.channel,
];

async function recordSuppressed(
  { db, clock }: OutboxDeps,
  message: Message,
  channel: MessageChannel,
  reason: SuppressionReason,
  replaceIncomplete = false
): Promise<void> {
  const now = clock.now();
  const insert = db.insert(messageDelivery).values({
    id: uuidv7(now),
    ...deliveryKey(message, channel),
    status: "suppressed",
    reason,
    createdAt: now,
    updatedAt: now,
  });
  if (replaceIncomplete) {
    // This path's rows are claimed as `pending` (claimDelivery). Only
    // contact-delivery.ts claims rows as `sending`, for an in-flight send,
    // so a suppression never overwrites one.
    await insert.onConflictDoUpdate({
      target: ONCE_TARGET,
      set: { status: "suppressed", reason, updatedAt: now },
      setWhere: inArray(messageDelivery.status, ["pending", "failed"]),
    });
    return;
  }
  await insert.onConflictDoNothing({ target: ONCE_TARGET });
}

function rendered(message: InboxMessage, channel: MessageChannel) {
  const template = message.templates[channel]!;
  return {
    version: template.version,
    // A subject is one header line: a line break from a stored template
    // or a value (a name) would start another header.
    subject:
      template.subject === null
        ? null
        : oneLineSubject(renderTemplate(template.subject, message.values)),
    body: renderTemplate(template.body, message.values),
    dltTemplateId: template.dltTemplateId,
  };
}

export async function deliverInApp(
  { db, clock, cipher }: OutboxDeps,
  message: InboxMessage
): Promise<void> {
  const content = rendered(message, "in_app");
  const now = clock.now();
  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(messageDelivery)
      .values({
        id: uuidv7(now),
        ...deliveryKey(message, "in_app"),
        templateVersion: content.version,
        status: "sent",
        attempts: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: ONCE_TARGET })
      .returning({ id: messageDelivery.id });
    // Already in the inbox from an earlier delivery of this event.
    if (!created) return;
    const title = content.subject ?? "";
    // An announcement's copy can name personal help contacts.
    const copy =
      message.delivery.eventType === "competition.announcement_sent" ||
      message.delivery.eventType === "ambassador.application_declined"
        ? {
            title: "",
            body: "",
            titleCiphertext: cipher.encrypt(INBOX_TITLE_PURPOSE, title),
            bodyCiphertext: cipher.encrypt(INBOX_BODY_PURPOSE, content.body),
          }
        : { title, body: content.body };
    await tx.insert(inboxItem).values({
      id: uuidv7(now),
      userId: message.recipient.id,
      deliveryId: created.id,
      templateKey: message.route.templateKey,
      ...copy,
      link: message.link ?? null,
      createdAt: now,
    });
  });
}

/** The delivery row to send on, or null when it is already done. */
async function claimDelivery(
  db: AppDb,
  now: Date,
  message: Message,
  channel: MessageChannel
): Promise<string | null> {
  const key = deliveryKey(message, channel);
  await db
    .insert(messageDelivery)
    .values({
      id: uuidv7(now),
      ...key,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: ONCE_TARGET });
  const [row] = await db
    .select({ id: messageDelivery.id, status: messageDelivery.status })
    .from(messageDelivery)
    .where(
      and(
        eq(messageDelivery.eventId, key.eventId),
        eq(messageDelivery.templateKey, key.templateKey),
        eq(messageDelivery.userId, key.userId),
        eq(messageDelivery.channel, key.channel)
      )
    );
  if (!row || row.status === "sent" || row.status === "suppressed") {
    return null;
  }
  return row.id;
}

async function deliverByPort(
  deps: OutboxDeps,
  message: Message,
  channel: "email" | "sms",
  { suppressDisabledEmail = false } = {}
): Promise<{ deliveryId: string; error: unknown } | null> {
  const now = deps.clock.now();
  const deliveryId = await claimDelivery(deps.db, now, message, channel);
  if (!deliveryId) return null;
  const content = rendered(message, channel);
  const tracked =
    channel === "email" &&
    (message.delivery.eventType === "registration.competition_cancelled" ||
      message.delivery.eventType ===
        "institution_registration.competition_cancelled" ||
      message.delivery.eventType === "competition_invitation.due");
  // A pending tracked email with an attempt already recorded may
  // have reached the provider. Only a definite rejection can be retried.
  const [claimed] = await deps.db
    .update(messageDelivery)
    .set({
      ...(tracked ? { status: "pending" as const } : {}),
      templateVersion: content.version,
      attempts: sql`${messageDelivery.attempts} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(messageDelivery.id, deliveryId),
        tracked
          ? or(
              eq(messageDelivery.status, "failed"),
              and(
                eq(messageDelivery.status, "pending"),
                eq(messageDelivery.attempts, 0)
              )
            )
          : undefined
      )
    )
    .returning({ id: messageDelivery.id });
  const uncertain = () => ({
    deliveryId,
    error: new Error(
      `${message.delivery.eventType === "competition_invitation.due" ? "Competition invitation" : "Cancellation"} email for delivery ${deliveryId} needs reconciliation`
    ),
  });
  if (!claimed) return tracked ? uncertain() : null;
  try {
    if (channel === "email") {
      await deps.email.send(
        {
          to: message.recipient.email!,
          subject: content.subject ?? "",
          text: content.body,
          html: renderEmailHtml(content.body),
        },
        {
          ...(tracked ? { deliveryId } : {}),
          templateKey: message.route.templateKey,
        }
      );
    } else {
      await deps.sms.send({
        to: readStoredPhone(deps, message.recipient.storedPhone!),
        template: "message",
        dltTemplateId: content.dltTemplateId!,
        vars: message.values,
        text: content.body,
      });
    }
  } catch (error) {
    if (
      suppressDisabledEmail &&
      channel === "email" &&
      error instanceof EmailTemplateNotAllowedError
    ) {
      await deps.db
        .update(messageDelivery)
        .set({
          status: "suppressed",
          reason: "email_disabled",
          updatedAt: deps.clock.now(),
        })
        .where(eq(messageDelivery.id, deliveryId));
      return null;
    }
    if (tracked && !(error instanceof EmailNotSentError)) return uncertain();
    await deps.db
      .update(messageDelivery)
      .set({ status: "failed", updatedAt: deps.clock.now() })
      .where(eq(messageDelivery.id, deliveryId));
    return { deliveryId, error };
  }
  await deps.db
    .update(messageDelivery)
    .set({ status: "sent", updatedAt: deps.clock.now() })
    .where(eq(messageDelivery.id, deliveryId));
  return null;
}
