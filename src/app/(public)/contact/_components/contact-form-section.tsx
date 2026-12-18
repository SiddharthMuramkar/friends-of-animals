import { getTranslations } from "next-intl/server";

import { SectionHeading } from "@/components/site/heading";
import { Live } from "@/components/site/live";
import { Section } from "@/components/site/section";
import { buildEnv } from "@/env";
import { defaultContactFormEnabled } from "@/server/modules/contact/domain/form-setting";
import { CONTACT_FIELD_LIMITS } from "@/server/modules/contact/domain/limits";
import { CONTACT_TOPICS } from "@/server/modules/contact/domain/routing";

import {
  loadContactFormEnabled,
  loadPublishedContactFormEnabled,
} from "../_lib/form-enabled";
import { ContactForm } from "./contact-form";

type ContactTranslator = Awaited<ReturnType<typeof getTranslations<"contact">>>;
type FormTranslator = Awaited<
  ReturnType<typeof getTranslations<"contactForm">>
>;
type CalloutTranslator = Awaited<
  ReturnType<typeof getTranslations<"common.callout">>
>;

function ContactFormSectionView({
  open,
  t,
  tf,
  tc,
}: {
  open: boolean;
  t: ContactTranslator;
  tf: FormTranslator;
  tc: CalloutTranslator;
}) {
  if (!open) {
    return (
      <Section hue="neutral" tone="tint" labelledBy="form-title">
        <SectionHeading id="form-title" title={tf("closed.title")} />
        <p className="mt-2 text-ink-muted">{tf("closed.body")}</p>
      </Section>
    );
  }
  return (
    <Section hue="neutral" tone="tint" labelledBy="form-title">
      <div className="mx-auto max-w-3xl">
        <h2 id="form-title" className="text-h3">
          {tf("title")}
        </h2>
        <p className="mt-2 text-ink-muted">{tf("lead")}</p>
        <div className="mt-8 rounded-3xl border-2 border-border bg-surface p-5 sm:p-8">
          <ContactForm
            limits={CONTACT_FIELD_LIMITS}
            topics={CONTACT_TOPICS.map((value) => ({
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
  );
}

/** Renders the open form or the closed notice for a resolved `contact.formEnabled` value. */
export async function ContactFormSection({ open }: { open: boolean }) {
  const [t, tf, tc] = await Promise.all([
    getTranslations("contact"),
    getTranslations("contactForm"),
    getTranslations("common.callout"),
  ]);
  return <ContactFormSectionView open={open} t={t} tf={tf} tc={tc} />;
}

/**
 * The contact form section, driven by the runtime setting `contact.formEnabled`.
 * Keeps the static shell fail-closed in production (open in local/CI builds)
 * and reads the published setting into the regenerated static shell so opening
 * it in production renders the form once without flashing the closed notice.
 */
export async function LiveContactFormSection() {
  const [t, tf, tc] = await Promise.all([
    getTranslations("contact"),
    getTranslations("contactForm"),
    getTranslations("common.callout"),
  ]);
  return (
    <Live
      fallback={defaultContactFormEnabled(buildEnv().APP_ENV)}
      load={loadContactFormEnabled}
      published={loadPublishedContactFormEnabled}
    >
      {(open) => <ContactFormSectionView open={open} t={t} tf={tf} tc={tc} />}
    </Live>
  );
}
