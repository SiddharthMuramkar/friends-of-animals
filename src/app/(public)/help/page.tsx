import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { CallLink } from "@/components/site/call-link";
import { Callout } from "@/components/site/callout";
import { Disclosure } from "@/components/site/disclosure";
import { PageHeader, SectionHeading } from "@/components/site/heading";
import { InPageLink } from "@/components/site/in-page-link";
import { inlineLink, textLink } from "@/components/site/link-styles";
import { Live } from "@/components/site/live";
import { ReadToMe } from "@/components/site/read-to-me";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { HELP_GROUPS } from "@/content/help/guide";
import {
  isChanging,
  linesNow,
  type HelpSection,
  type SiteCapabilities,
} from "@/content/help/types";
import { ROUTES } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

import { GuideText } from "./_components/guide-text";
import {
  loadCapabilities,
  loadPublishedCapabilities,
} from "./_lib/capabilities";

const HUE = ROUTES.help.hue;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("help.meta");
  return pageMetadata({
    title: t("title"),
    description: t("description"),
    path: ROUTES.help.path,
  });
}

/** The steps, or what to do instead; both when we can't tell. */
async function SectionBody({
  section,
  capabilities,
}: {
  section: HelpSection;
  capabilities: SiteCapabilities | null;
}) {
  const t = await getTranslations("help");
  const { title, route, needs = [], closed } = section;
  const intro = linesNow(section.intro, capabilities);
  const steps = linesNow(section.steps, capabilities);
  const notes = linesNow(section.notes, capabilities);
  const isOpen = needs.every((need) => capabilities?.[need]);
  if (closed && capabilities && !isOpen)
    return (
      <p className="mt-3">
        <GuideText>{closed}</GuideText>
      </p>
    );
  return (
    <>
      {intro.map((line) => (
        <p key={line} className="mt-3">
          <GuideText>{line}</GuideText>
        </p>
      ))}
      {steps.length > 0 ? (
        <ol className="mt-3 list-decimal space-y-2 pl-7 marker:font-bold">
          {steps.map((line) => (
            <li key={line} className="pl-1">
              <GuideText>{line}</GuideText>
            </li>
          ))}
        </ol>
      ) : null}
      {notes.length > 0 ? (
        <ul className="mt-3 list-disc space-y-2 pl-7">
          {notes.map((line) => (
            <li key={line} className="pl-1">
              <GuideText>{line}</GuideText>
            </li>
          ))}
        </ul>
      ) : null}
      {closed && !isOpen ? (
        <p className="mt-3 border-s-4 border-border-strong ps-4">
          {t("maybeClosed")}
          <GuideText>{closed}</GuideText>
        </p>
      ) : null}
      {route && route !== "/" && !route.includes("[") ? (
        <p className="mt-3 print:hidden" data-noread>
          <SiteLink href={route} className={inlineLink}>
            {t.rich("goTo", {
              title,
              sr: (chunks) => <span className="sr-only">{chunks}</span>,
            })}
          </SiteLink>
        </p>
      ) : null}
    </>
  );
}

export default async function HelpPage() {
  const t = await getTranslations("help");

  return (
    <article data-print-page>
      <Section hue={HUE} tone="tint" className="pt-8 sm:pt-12 print:pt-0">
        <PageHeader
          eyebrow={t("eyebrow")}
          tile="blue"
          title={t("title")}
          lead={t("lead")}
        />
        <Callout
          tone="danger"
          title={t("urgent.title")}
          className="mt-6 max-w-3xl"
        >
          <p>
            {t.rich("urgent.body", {
              call: (chunks) => <CallLink number="112">{chunks}</CallLink>,
              child: (chunks) => <CallLink number="1098">{chunks}</CallLink>,
              link: (chunks) => (
                <SiteLink href={ROUTES.hurtAnimal.path} className={textLink}>
                  {chunks}
                </SiteLink>
              ),
            })}
          </p>
        </Callout>
        <nav
          id="topics"
          aria-labelledby="topics-title"
          className="mt-8 max-w-3xl print:hidden"
        >
          <h2 id="topics-title" className="text-h4">
            {t("contents")}
          </h2>
          <div className="mt-3 space-y-3">
            {HELP_GROUPS.map((group) => (
              <Disclosure key={group.id} summary={group.title}>
                <ul>
                  {group.sections.map(({ id, title }) => (
                    <li key={id}>
                      <InPageLink
                        href={`#${id}`}
                        className={`${inlineLink} inline-block py-2`}
                      >
                        {title}
                      </InPageLink>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            ))}
          </div>
        </nav>
      </Section>

      {HELP_GROUPS.map((group, i) => (
        <Section
          key={group.id}
          id={group.id}
          hue={HUE}
          tone={i % 2 === 0 ? "plain" : "tint"}
          labelledBy={`${group.id}-title`}
          className="print:py-3"
        >
          <SectionHeading id={`${group.id}-title`} title={group.title} />
          <ReadToMe targetId={group.id} group={group.title} className="mt-4" />
          <div className="mt-4 max-w-prose divide-y-2 divide-border">
            {group.sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                aria-labelledby={`${section.id}-title`}
                className="py-6"
              >
                <h3
                  id={`${section.id}-title`}
                  className="text-h4 leading-tight"
                >
                  {section.title}
                </h3>
                {isChanging(section) ? (
                  <Live
                    fallback={null}
                    load={loadCapabilities}
                    published={loadPublishedCapabilities}
                  >
                    {(capabilities: SiteCapabilities | null) => (
                      <SectionBody
                        section={section}
                        capabilities={capabilities}
                      />
                    )}
                  </Live>
                ) : (
                  <SectionBody section={section} capabilities={null} />
                )}
              </section>
            ))}
          </div>
          <p className="mt-2 print:hidden" data-noread>
            <InPageLink href="#topics" className={inlineLink}>
              {t("top")}
            </InPageLink>
          </p>
        </Section>
      ))}
    </article>
  );
}
