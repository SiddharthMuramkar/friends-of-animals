import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { Illustration } from "@/components/art/illustration";
import { TextField } from "@/components/form";
import { buttonStyles } from "@/components/site/button-styles";
import { Callout } from "@/components/site/callout";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { InPageLink } from "@/components/site/in-page-link";
import { inlineLink, textLink } from "@/components/site/link-styles";
import { PrintButton } from "@/components/site/print-button";
import { ReadToMe } from "@/components/site/read-to-me";
import { Section } from "@/components/site/section";
import {
  BITE_FIRST_AID,
  HURT_ANIMAL_GROWN_UP,
  HURT_ANIMAL_KID_STEPS,
  HURT_ANIMAL_KINDS,
  RESCUE_SOURCES,
} from "@/content/awareness/rescue";
import {
  EMERGENCY_CARDS,
  type HelpLine,
  SNAKEBITE_SOURCES,
} from "@/content/help/emergency";
import type { SiteArtId } from "@/lib/art";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { CallButton, WhoToCall } from "./_components/who-to-call";

// Someone may be standing on a road with an old phone: links, lists and one
// plain GET form, so everything works before, and without, any script.

const HUE = ROUTES.hurtAnimal.hue;

const ART: Record<(typeof HURT_ANIMAL_KINDS)[number]["id"], SiteArtId> = {
  "dog-cat": "portrait-indie-dog",
  bird: "portrait-rock-pigeon",
  farm: "portrait-cow",
  wild: "sticker-palm-squirrel",
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("hurtAnimal.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.hurtAnimal.path,
  });
}

function Steps({ steps }: { steps: readonly ReactNode[] }) {
  return (
    <ol className="mt-5 max-w-prose list-decimal space-y-3 pl-7 text-lead marker:font-bold print:mt-2 print:space-y-1 print:text-body">
      {steps.map((step, i) => (
        <li key={i} className="pl-1">
          {step}
        </li>
      ))}
    </ol>
  );
}

const named = (steps: readonly { title: string; text: string }[]) =>
  steps.map(({ title, text }) => (
    <>
      <strong>{title}:</strong> {text}
    </>
  ));

async function CallButtons({ lines }: { lines: readonly HelpLine[] }) {
  const t = await getTranslations("hurtAnimal.numbers");
  return (
    <ul className="mt-4 flex flex-wrap gap-3" data-noread>
      {lines.map(({ number }) => (
        <li key={number}>
          <CallButton number={number} label={t("call", { number })} />
        </li>
      ))}
    </ul>
  );
}

export default async function HurtAnimalPage() {
  const t = await getTranslations("hurtAnimal");
  const { bite, snakebite } = EMERGENCY_CARDS;
  const call = (chunks: ReactNode) => <strong>{chunks}</strong>;

  return (
    <article data-print-page>
      <Section hue={HUE} tone="tint" className="pt-8 sm:pt-12 print:pt-0">
        <PageHeader
          eyebrow={t("eyebrow")}
          tile="red"
          title={t("title")}
          lead={t("lead")}
        />
        <nav aria-label={t("chooseLabel")} className="mt-6 print:hidden">
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-3 sm:gap-4">
            {HURT_ANIMAL_KINDS.map(({ id }) => (
              <li key={id}>
                <InPageLink
                  href={`#${id}`}
                  className="flex h-full min-h-32 flex-col items-center justify-end gap-2 rounded-3xl border-3 border-ink bg-surface p-3 text-center font-display text-lead leading-tight font-bold text-ink shadow-warm hover:bg-surface-muted active:bg-surface-muted motion-safe:active:scale-[0.98]"
                >
                  <Illustration
                    id={ART[id]}
                    decorative
                    sizes="112px"
                    className="w-20 max-w-full sm:w-28"
                  />
                  {t(`kinds.${id}.choice`)}
                </InPageLink>
              </li>
            ))}
          </ul>
        </nav>
        <Callout
          tone="danger"
          title={t("person.title")}
          className="mt-6 max-w-3xl"
        >
          <p>{t.rich("person.body", { call })}</p>
          <p data-noread>
            <CallButton
              number="112"
              label={t("numbers.call", { number: "112" })}
            />
          </p>
          <ul
            className="flex flex-wrap gap-x-6 gap-y-1 print:hidden"
            data-noread
          >
            <li>
              <InPageLink href="#bitten" className={inlineLink}>
                {t("person.bitten")}
              </InPageLink>
            </li>
            <li>
              <InPageLink href="#snakebite" className={inlineLink}>
                {t("person.snakebite")}
              </InPageLink>
            </li>
          </ul>
        </Callout>
        <p className="mt-5 max-w-prose font-semibold">{t("note")}</p>
      </Section>

      <Section hue={HUE} labelledBy="kids-title" className="print:py-3">
        <SectionHeading
          id="kids-title"
          title={t("kids.title")}
          lead={t("kids.lead")}
        />
        <Steps steps={HURT_ANIMAL_KID_STEPS} />
      </Section>

      {HURT_ANIMAL_KINDS.map(({ id, helplines, steps }, i) => (
        <Section
          key={id}
          id={id}
          hue={HUE}
          tone={i % 2 === 0 ? "tint" : "plain"}
          labelledBy={`${id}-title`}
          className="print:py-3"
        >
          <SectionHeading id={`${id}-title`} title={t(`kinds.${id}.title`)} />
          <ReadToMe
            targetId={id}
            group={t(`kinds.${id}.title`)}
            className="mt-4"
          />
          <Steps steps={steps} />
          <WhoToCall animals={helplines} id={`${id}-numbers`} />
          {id === "bird" ? (
            <p className="mt-4 max-w-prose">
              {t.rich("numbers.bigBird", {
                link: (chunks) => (
                  <InPageLink href="#wild-numbers" className={textLink}>
                    {chunks}
                  </InPageLink>
                ),
              })}
            </p>
          ) : null}
        </Section>
      ))}

      <Section
        hue={HUE}
        tone="tint"
        labelledBy="near-title"
        className="print:hidden"
      >
        <SectionHeading
          id="near-title"
          title={t("near.title")}
          lead={t("near.body")}
        />
        <form
          action={ROUTES.ngos.path}
          method="get"
          className="mt-5 flex max-w-xl flex-col items-start gap-4"
          data-noread
        >
          <input type="hidden" name="radius" value="50" />
          <TextField
            id="near-pin"
            name="pin"
            label={t("near.pin")}
            hint={t("near.pinHint")}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={7}
          />
          <button type="submit" className={buttonStyles({ size: "lg" })}>
            {t("near.submit")}
          </button>
          <noscript>
            <p className="font-semibold">{t("near.noScript")}</p>
          </noscript>
        </form>
      </Section>

      <Section
        id="bitten"
        hue={HUE}
        labelledBy="bitten-title"
        className="print:py-3"
      >
        <SectionHeading
          id="bitten-title"
          title={t("bitten.title")}
          lead={t("bitten.lead")}
        />
        <ReadToMe
          targetId="bitten"
          group={t("bitten.title")}
          className="mt-4"
        />
        <Steps steps={named(BITE_FIRST_AID)} />
        <p className="mt-5 max-w-prose font-semibold">{bite.steps.at(-1)}</p>
        <CallButtons lines={bite.lines} />
      </Section>

      <Section
        id="snakebite"
        hue={HUE}
        tone="tint"
        labelledBy="snakebite-title"
        className="print:py-3"
      >
        <SectionHeading
          id="snakebite-title"
          title={snakebite.title}
          lead={t("snakebite.lead")}
        />
        <ReadToMe
          targetId="snakebite"
          group={snakebite.title}
          className="mt-4"
        />
        <Steps steps={snakebite.steps} />
        <CallButtons lines={snakebite.lines} />
      </Section>

      <Section hue={HUE} labelledBy="more-title" className="print:py-3">
        <SectionHeading
          id="more-title"
          title={t("more.title")}
          lead={t("more.lead")}
        />
        <Steps steps={named(HURT_ANIMAL_GROWN_UP)} />
        <p className="mt-6 max-w-prose font-semibold">{t("review")}</p>
        <div className="mt-8 max-w-3xl print:hidden" data-noread>
          <h2 className="text-h4">{t("keep.title")}</h2>
          <p className="mt-2">{t("keep.body")}</p>
          <div className="mt-4">
            <PrintButton label={t("keep.print")} />
          </div>
        </div>
        <div className="mt-8 max-w-3xl text-sm" data-noread>
          <h2 className="font-sans text-body font-bold">{t("sources")}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {[...RESCUE_SOURCES, ...SNAKEBITE_SOURCES].map(({ label, url }) => (
              <li key={url}>
                <a href={url} className={textLink}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </article>
  );
}
