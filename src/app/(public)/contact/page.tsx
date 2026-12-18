import { Mail, MapPin, Phone, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteLink } from "@/components/site/site-link";
import type { ReactNode } from "react";

import { CmsDraftPreview } from "@/app/_components/cms-draft-preview";
import { Illustration } from "@/components/art/illustration";
import { ButtonLink } from "@/components/site/button-link";
import { CONTACT_LINK, ContactFact } from "@/components/site/contact-fact";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { LcpPhoto } from "@/components/site/lcp-photo";
import { Live } from "@/components/site/live";
import { Placeholder } from "@/components/site/placeholder";
import { Section } from "@/components/site/section";
import { TileMarker } from "@/components/site/tile";
import { CONTACT_FIELD_LIMITS } from "@/server/modules/contact/domain/limits";
import { CONTACT_TOPICS } from "@/server/modules/contact/domain/routing";
import { contactHref } from "@/lib/contact";
import { DASHBOARD_VOLUNTEER } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";
import { WithOrgFacts } from "@/components/site/with-org-facts";
import { isFactShown } from "@/lib/site";
import { buildEnv } from "@/env";
import { cn } from "@/lib/utils";
import type { OrgFacts } from "@/server/modules/cms/domain/org-facts";
import { loadFactsPreview } from "@/server/modules/cms/site-pages";

import { ContactForm } from "./_components/contact-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("contact.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.contact.path,
  });
}

/** ContactTopic values, in the form's order. */
const TOPICS = CONTACT_TOPICS;
const TOPIC_LINKS = {
  NGOS: ROUTES.ngos.path,
  ADOPTION: ROUTES.adopt.path,
  VOLUNTEERING: DASHBOARD_VOLUNTEER,
} as const;

const LINK =
  "inline-flex min-h-11 max-w-full items-center font-semibold text-link underline decoration-2 underline-offset-4 wrap-anywhere hover:text-link-hover active:text-link-hover active:decoration-3";

/** The safety box's helplines: tel: links, as in the footer. */
const SAFETY_LINE = `${CONTACT_LINK} font-semibold`;
const call = (number: string) => (chunks: ReactNode) => (
  <a href={contactHref("phone", number)} className={SAFETY_LINE}>
    {chunks}
  </a>
);

export default async function Page() {
  const t = await getTranslations("contact");
  const tf = await getTranslations("contactForm");
  const tc = await getTranslations("common.callout");
  // Production leaves out unconfirmed details with their labels, and the
  // whole "How to reach us" column once none is left.
  const contactSection = (facts: OrgFacts) => {
    const { email, phone, address } = facts;
    const details = (
      [
        { key: "email", icon: Mail, fact: email },
        { key: "phone", icon: Phone, fact: phone },
        { key: "address", icon: MapPin, fact: address },
      ] as const
    ).filter(({ fact }) => isFactShown(fact));
    return (
      <Section
        labelledBy={details.length > 0 ? "details-title" : "topics-title"}
      >
        <div
          className={cn(
            "grid grid-cols-1 gap-12",
            details.length > 0
              ? "lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
              : "mx-auto max-w-5xl"
          )}
        >
          {details.length > 0 ? (
            <div className="min-w-0">
              <SectionHeading id="details-title" title={t("details.title")} />
              <dl className="mt-8 grid grid-cols-1 gap-4">
                {details.map(({ key, icon: Icon, fact }) => (
                  <div
                    key={key}
                    className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 rounded-3xl border-2 border-border bg-surface p-4"
                  >
                    <dt className="contents">
                      <span
                        aria-hidden="true"
                        className="row-span-2 grid size-11 place-items-center rounded-[22%] bg-section-blue text-section-blue-heading"
                      >
                        <Icon className="size-5" />
                      </span>
                      <span className="min-w-0 text-sm font-semibold text-ink-muted wrap-anywhere">
                        {t(`details.${key}`)}
                      </span>
                    </dt>
                    <dd className="col-start-2 mt-0.5 min-w-0 wrap-anywhere">
                      {key === "address" ? (
                        <Placeholder fact={fact} />
                      ) : (
                        <ContactFact kind={key} fact={fact} />
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 font-display text-lead font-semibold">
                {t("details.reply")}
              </p>
              {/* "Until then, please use email": only true beside an email. */}
              {isFactShown(email) ? (
                <p className="mt-2 text-ink-muted">{t("details.form")}</p>
              ) : null}
            </div>
          ) : null}

          <div className="min-w-0">
            {/* The crow who carries your message, in the heading row's free
                end. Here, not by the details: production can leave those out. */}
            <div className="relative">
              <h2 id="topics-title" className="text-h3">
                {t("topics.title")}
              </h2>
              <Illustration
                id="crow-envelope"
                sizes="64px"
                decorative
                pop
                className="absolute end-0 bottom-0 hidden w-16 sm:block"
              />
            </div>
            <p className="mt-3 text-ink-muted">{t("topics.lead")}</p>
            <ul
              className={cn(
                "mt-6 grid grid-cols-1 gap-3",
                details.length === 0 && "sm:grid-cols-2"
              )}
            >
              {TOPICS.map((k) => (
                <li
                  key={k}
                  className="rounded-3xl border-2 border-border bg-surface p-5"
                >
                  <h3 className="flex items-center gap-2 font-sans text-body font-bold">
                    <TileMarker hue="blue" size="sm" />
                    <span className="min-w-0 wrap-anywhere">
                      {t(`topics.items.${k}.title`)}
                    </span>
                  </h3>
                  <p className="mt-1.5 text-ink-muted">
                    {t(`topics.items.${k}.body`)}
                  </p>
                  {k === "NGOS" || k === "ADOPTION" || k === "VOLUNTEERING" ? (
                    <SiteLink href={TOPIC_LINKS[k]} className={LINK}>
                      {t(`topics.items.${k}.link`)}
                    </SiteLink>
                  ) : null}
                </li>
              ))}
              <li className="rounded-3xl border-2 border-danger-border bg-danger-bg p-5">
                <h3 className="flex items-center gap-2 font-sans text-body font-bold">
                  <ShieldAlert
                    aria-hidden="true"
                    className="size-4 shrink-0 text-danger"
                  />
                  <span className="min-w-0 wrap-anywhere">
                    {t("topics.safeguarding.title")}
                  </span>
                </h3>
                <p className="mt-1.5 text-ink">
                  {t("topics.safeguarding.body")}
                </p>
                <SiteLink href={ROUTES.safeguarding.path} className={LINK}>
                  {t("topics.safeguarding.link")}
                </SiteLink>
              </li>
            </ul>
          </div>
        </div>
      </Section>
    );
  };

  return (
    <>
      <Section hue="neutral" tone="tint" className="pt-10 sm:pt-14">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14">
          <div>
            <PageHeader
              eyebrow={t("hero.eyebrow")}
              tile="blue"
              title={t("hero.title")}
              lead={t("hero.lead")}
            />
            {/* Site facts preview here: in Draft Mode, say so.*/}
            <Live fallback={null} load={loadFactsPreview}>
              {(preview) => (preview ? <CmsDraftPreview {...preview} /> : null)}
            </Live>
            <aside
              aria-labelledby="safety-title"
              className="mt-8 max-w-xl rounded-3xl border-2 border-danger-border bg-danger-bg p-5 sm:p-6"
            >
              <h2
                id="safety-title"
                className="flex items-center gap-2 font-sans text-lead font-bold text-danger"
              >
                <ShieldAlert aria-hidden="true" className="size-6 shrink-0" />
                <span className="min-w-0 wrap-anywhere">
                  {t("safety.title")}
                </span>
              </h2>
              <p className="mt-2 text-ink">
                {t.rich("safety.body", {
                  emergency: call("112"),
                  childline: call("1098"),
                  cyberLine: call("1930"),
                  cyberSite: (chunks) => (
                    <a
                      href="https://cybercrime.gov.in"
                      rel="noreferrer"
                      className={SAFETY_LINE}
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </p>
              <SiteLink href={ROUTES.safeguarding.path} className={LINK}>
                {t("safety.link")}
              </SiteLink>
            </aside>
          </div>
          {/* On phones a half-width print, smaller than the safety note's
              text, so text stays the LCP element (see /donate). LcpPhoto,
              not Photo: next/image's client code would cost this page
              about 5.7 kB of its JS budget.*/}
          <LcpPhoto
            id="dog-thrissur-happy-white"
            sizes="(min-width: 1024px) min(40vw, 512px), (min-width: 640px) min(92vw, 512px), 46vw"
            frame="blue"
            frameCorner="top-right"
            caption={t("hero.photoCaption")}
            className="aspect-4/3"
            figureClassName="ml-auto mr-2 w-1/2 rotate-2 sm:mx-auto sm:w-full sm:max-w-lg sm:rotate-0"
          />
        </div>
      </Section>

      <WithOrgFacts>{(facts) => contactSection(facts)}</WithOrgFacts>

      {buildEnv().APP_ENV === "production" ? (
        <Section hue="neutral" tone="tint" labelledBy="form-title">
          <SectionHeading id="form-title" title={tf("closed.title")} />
          <p className="mt-2 text-ink-muted">{tf("closed.body")}</p>
        </Section>
      ) : (
        <Section hue="neutral" tone="tint" labelledBy="form-title">
          <div className="mx-auto max-w-3xl">
            <h2 id="form-title" className="text-h3">
              {tf("title")}
            </h2>
            <p className="mt-2 text-ink-muted">{tf("lead")}</p>
            <div className="mt-8 rounded-3xl border-2 border-border bg-surface p-5 sm:p-8">
              <ContactForm
                limits={CONTACT_FIELD_LIMITS}
                topics={TOPICS.map((value) => ({
                  value,
                  label: t(`topics.items.${value}.title`),
                }))}
                labels={{
                  topic: { legend: tf("topic.legend") },
                  detailsLegend: tf("detailsLegend"),
                  safeguarding: {
                    label: tf("safeguarding.label"),
                    body: tf("safeguarding.body"),
                    link: tf("safeguarding.link"),
                  },
                  name: { label: tf("name.label") },
                  email: { label: tf("email.label"), hint: tf("email.hint") },
                  organisation: { label: tf("organisation.label") },
                  subject: { label: tf("subject.label") },
                  message: {
                    label: tf("message.label"),
                    hint: tf("message.hint"),
                  },
                  honeypot: tf("honeypot"),
                  privacy: tf("privacy"),
                  privacyLink: tf("privacyLink"),
                  send: tf("send"),
                  sending: tf("sending"),
                  sendAnother: tf("sendAnother"),
                  problem: tc("danger"),
                  done: tc("success"),
                }}
              />
            </div>
          </div>
        </Section>
      )}

      <Section labelledBy="before-title">
        <h2 id="before-title" className="text-h3">
          {t("policies.title")}
        </h2>
        <p className="mt-2 text-ink-muted">{t("policies.body")}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          {(
            [
              ["pricing", ROUTES.pricing.path],
              ["refunds", ROUTES.refunds.path],
              ["privacy", ROUTES.privacy.path],
            ] as const
          ).map(([k, href]) => (
            <ButtonLink key={k} href={href} variant="secondary">
              {t(`policies.${k}`)}
            </ButtonLink>
          ))}
        </div>
      </Section>
    </>
  );
}
