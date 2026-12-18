import { Check, X } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { CardCover } from "@/components/showcase/card-cover";
import type { Neighbour } from "@/content/awareness/neighbours";

import { FlipCard } from "./flip-card";

/** One street-neighbour card: a fact on the front, good-neighbour tips behind. */
export async function NeighbourCard({ n }: { n: Neighbour }) {
  const t = await getTranslations("awareness.neighbours");
  // The street scene's rings link to the whole card, so a jump lands with
  // its photo in view, not on the title below it. FlipCard puts the id on
  // its outer box: this front face is inert while the card is turned.
  const cardId = `neighbour-${n.id}`;
  const titleId = `${cardId}-title`;

  const front = (
    <article
      aria-labelledby={titleId}
      className="flex h-full flex-col overflow-hidden rounded-3xl border-2 border-border bg-surface shadow-warm"
    >
      <CardCover
        id={n.imageId}
        sizes="(min-width: 1024px) 360px, (min-width: 640px) 46vw, 82vw"
      />
      <div className="flex flex-1 flex-col p-4 sm:p-6">
        <h3 id={titleId} className="text-h4 text-(--section-heading)">
          {n.name}
        </h3>
        <p className="text-sm text-ink-muted">
          <i lang="la">{n.latin}</i>
        </p>
        <p className="mt-2.5 font-hand text-lead text-teal-800 sm:mt-4 dark:text-teal-300">
          {t("didYouKnow")}
        </p>
        <p className="mt-1 font-display text-body leading-snug font-semibold text-ink sm:text-lead">
          {n.fact}
        </p>
      </div>
    </article>
  );

  const back = (
    <div className="flex h-full flex-col rounded-3xl border-2 border-teal-700 bg-section-teal p-4 shadow-warm sm:p-6">
      <p className="text-sm font-semibold text-ink-muted">{n.name}</p>
      <p className="font-display text-h4 leading-tight font-bold text-(--section-heading)">
        <span className="sr-only">{t("superpower")}: </span>
        {n.superpower}
      </p>
      <p className="mt-3 font-semibold text-ink sm:mt-4">{t("do")}</p>
      <ul className="mt-1 space-y-1.5 max-sm:text-sm sm:space-y-2">
        {n.good.map((line) => (
          <li key={line} className="flex gap-2">
            <Check
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-green-700 sm:mt-1 dark:text-green-400"
            />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 font-semibold text-ink sm:mt-4">{t("dont")}</p>
      <ul className="mt-1 space-y-1.5 max-sm:text-sm sm:space-y-2">
        {n.avoid.map((line) => (
          <li key={line} className="flex gap-2">
            <X
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-red-700 sm:mt-1 dark:text-red-400"
            />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <details className="group/d mt-3 rounded-2xl bg-surface p-3 text-sm sm:mt-4">
        <summary className="flex min-h-6 cursor-pointer items-center font-semibold text-ink active:opacity-80 pointer-coarse:min-h-11">
          {t("grownUps")}
        </summary>
        <div className="mt-2 space-y-2 text-ink">
          <p>
            <strong>{t("theStudy")}:</strong> {n.factDetail}
          </p>
          <p>{n.grownUps}</p>
        </div>
      </details>
    </div>
  );

  return (
    <FlipCard
      id={cardId}
      labelledBy={titleId}
      front={front}
      back={back}
      label={t("flipLabel", { name: n.name })}
      buttonText={t("flip")}
      // Rounded like the card, for the focus outline after a jump.
      className="h-full rounded-3xl"
    />
  );
}
