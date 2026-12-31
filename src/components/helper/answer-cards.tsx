import { clsx } from "clsx";
import {
  ArrowRight,
  ExternalLink,
  MousePointerClick,
  Phone,
} from "lucide-react";
import { useId } from "react";

import type { EmergencyCard } from "../../content/help/emergency";
import type { HelperCard } from "../../lib/helper/protocol";
import { isModifiedClick } from "../../lib/in-page";
import { buttonStyles } from "../site/button-styles";
import { calloutBox, CALLOUT_TONE } from "../site/callout-tone";
import { inlineLink, linkPressed } from "../site/link-styles";
import { SiteLink } from "../site/site-link";
import { chatStore } from "./chat-store";
import { fill, targetWords, words } from "./words";

const cardLink = clsx(buttonStyles({ variant: "secondary" }), "w-full");
const numberLink = `font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover ${linkPressed}`;

const telOf = (number: string) => `tel:${number.replace(/[^\d+]/g, "")}`;

/** A step, with the numbers it names ready to tap. */
function Step({
  text,
  lines,
}: {
  text: string;
  lines: EmergencyCard["lines"];
}) {
  const numbers = lines.map((line) => line.number);
  return text.split(/(\d+)/).map((part, i) =>
    numbers.includes(part) ? (
      <a key={i} href={telOf(part)} className={numberLink}>
        {part}
      </a>
    ) : (
      part
    )
  );
}

/** What to do now, and who to call. */
export function EmergencyNotice({ card }: { card: EmergencyCard }) {
  const titleId = useId();
  const { icon: Icon, box, label } = CALLOUT_TONE.danger;
  // Read aloud a line at a time, so each keeps its spaces.
  const calls = (
    <ul className="mt-3 space-y-3">
      {card.lines.map((line) => (
        <li key={line.number + line.name}>
          <a
            href={telOf(line.number)}
            className={clsx(buttonStyles({ size: "lg" }), "w-full")}
          >
            <Phone aria-hidden="true" />
            {fill(words.card.call, { number: line.number })}
          </a>{" "}
          <span className="mt-1 block text-sm">
            {line.name}{" "}
            {line.hours ? (
              <span className="block text-ink-muted">{line.hours}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-labelledby={titleId} className={clsx(calloutBox, box)}>
      <h4
        id={titleId}
        className={clsx("flex items-start gap-2 text-lead font-bold", label)}
      >
        <Icon aria-hidden="true" className="mt-1 size-5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{card.title}</span>
      </h4>
      {card.callFirst ? calls : null}
      <ol className="mt-3 list-decimal space-y-1 ps-6">
        {card.steps.map((step) => (
          <li key={step}>
            <Step text={step} lines={card.lines} />
          </li>
        ))}
      </ol>
      {card.callFirst ? null : calls}
      {card.href ? (
        <SiteLink
          href={card.href}
          className={clsx(inlineLink, "mt-2")}
          data-noread
        >
          {words.card.more}
        </SiteLink>
      ) : null}
    </section>
  );
}

/** The site's name for people: "awbi.gov.in". */
function siteOf(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" ? hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

/** The links under an answer: pages here, things to point at, and sources. */
export function AnswerLinks({
  cards,
  onFollow,
}: {
  cards: readonly HelperCard[];
  /** They are going to another page of the site. */
  onFollow: () => void;
}) {
  const sourcesId = useId();
  const here = cards.filter(
    (card) => card.kind === "page" || card.kind === "show"
  );
  const sources = cards.flatMap((card) => {
    const site = card.kind === "source" ? siteOf(card.url) : null;
    return card.kind === "source" && site ? [{ ...card, site }] : [];
  });
  return (
    <>
      {here.length > 0 ? (
        <ul className="mt-4 space-y-2">
          {here.map((card) => (
            <li key={card.kind === "show" ? card.target : card.href}>
              {card.kind === "show" ? (
                <SiteLink
                  href={card.href}
                  className={cardLink}
                  onClick={(event) => {
                    if (isModifiedClick(event)) return;
                    const { origin, pathname, search } = event.currentTarget;
                    const { location } = window;
                    // Already there: point without loading the page again.
                    if (
                      origin === location.origin &&
                      pathname === location.pathname &&
                      search === location.search
                    )
                      event.preventDefault();
                    chatStore.pointAt(card.target, card.href);
                  }}
                >
                  <span className="min-w-0 flex-1 text-start">
                    {targetWords("show", card.target)}
                  </span>
                  <MousePointerClick aria-hidden="true" />
                </SiteLink>
              ) : (
                <SiteLink
                  href={card.href}
                  className={cardLink}
                  onClick={(event) => {
                    if (!isModifiedClick(event)) onFollow();
                  }}
                >
                  <span className="min-w-0 flex-1 text-start">
                    {card.label}
                  </span>
                  <ArrowRight aria-hidden="true" />
                </SiteLink>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {sources.length > 0 ? (
        <section aria-labelledby={sourcesId} className="mt-4">
          <h4 id={sourcesId} className="text-sm font-bold text-ink-muted">
            {words.card.sources}
          </h4>
          <ul className="mt-1 space-y-2">
            {sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block min-h-11 py-1 wrap-anywhere"
                >
                  <span className="font-semibold text-link underline decoration-2 underline-offset-4 active:text-link-hover active:decoration-3">
                    {source.title}
                    <ExternalLink
                      aria-hidden="true"
                      className="ms-1.5 inline size-4"
                    />
                  </span>
                  <span className="mt-0.5 block text-sm text-ink-muted">
                    {source.year === null
                      ? fill(words.card.source, { site: source.site })
                      : fill(words.card.sourceYear, {
                          site: source.site,
                          year: source.year,
                        })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
