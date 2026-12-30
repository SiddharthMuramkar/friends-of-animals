import { Phone } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { buttonStyles } from "@/components/site/button-styles";
import {
  ANIMAL_HELPLINES,
  ANIMAL_SHORT_CODE,
  type HelplineAnimals,
} from "@/content/awareness/helplines";
import { contactHref } from "@/lib/contact";
import { indianStateName } from "@/server/modules/adoption/domain/details";

/** A button-sized number, with the place for people who can't see the card. */
export function CallButton({
  number,
  place,
  label,
}: {
  number: string;
  place?: string;
  label: string;
}) {
  return (
    <a
      href={contactHref("phone", number)}
      className={buttonStyles({
        variant: "primary",
        className: "print:min-h-0 print:p-0",
      })}
    >
      <Phone aria-hidden="true" />
      {label}
      {place ? <span className="sr-only"> ({place})</span> : null}
    </a>
  );
}

/** The helplines for one kind of animal, by State, all visible on paper. */
export async function WhoToCall({
  animals,
  id,
}: {
  animals: HelplineAnimals;
  id: string;
}) {
  const [t, format] = await Promise.all([
    getTranslations("hurtAnimal.numbers"),
    getFormatter(),
  ]);
  const lines = ANIMAL_HELPLINES.filter((line) => line.animals === animals)
    .map((line) => ({ ...line, stateName: indianStateName(line.state) }))
    .sort((a, b) => a.stateName.localeCompare(b.stateName));
  const call = (chunks: ReactNode) => <strong>{chunks}</strong>;
  const checked = format.dateTime(new Date(ANIMAL_SHORT_CODE.checked), "long");

  return (
    <div className="mt-6 rounded-3xl border-2 border-border-strong bg-surface p-4 sm:p-6 print:mt-4 print:p-3">
      <h3 id={id} className="text-h4 leading-tight">
        {t(animals)}
      </h3>
      {animals === "farm" ? (
        // One number for every State, so the States are a sentence.
        <>
          <p className="mt-3">{t("farmBody")}</p>
          <p className="mt-2 font-semibold">
            {format.list(
              lines.map((line) => line.stateName),
              "and"
            )}
          </p>
          <p className="mt-4">
            <CallButton
              number={ANIMAL_SHORT_CODE.number}
              label={t("call", { number: ANIMAL_SHORT_CODE.number })}
            />
          </p>
          <p className="mt-4 font-semibold">{t("farmHours")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {lines.map((line) =>
              line.hours ? (
                <li key={line.state}>
                  {t("farmHoursItem", {
                    state: line.stateName,
                    hours: line.hours,
                  })}
                </li>
              ) : null
            )}
          </ul>
          <p className="mt-4">{t.rich("elsewhereFarm", { call })}</p>
        </>
      ) : (
        <>
          <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3 print:grid-cols-2 print:gap-2">
            {lines.map((line) => {
              const place = line.place
                ? t("place", { state: line.stateName, place: line.place })
                : line.stateName;
              return (
                <li
                  key={`${line.state}-${line.number}`}
                  className="flex min-w-0 break-inside-avoid flex-col items-start gap-2 rounded-2xl border border-border-strong p-3"
                >
                  <div className="min-w-0">
                    <p className="font-bold wrap-anywhere">{place}</p>
                    <p className="text-sm text-ink-muted">{line.name}</p>
                    {line.hours ? (
                      <p className="text-sm text-ink-muted">{line.hours}</p>
                    ) : null}
                  </div>
                  <p>
                    <CallButton
                      number={line.number}
                      place={place}
                      label={t("call", { number: line.number })}
                    />
                  </p>
                </li>
              );
            })}
          </ul>
          <p className="mt-4">
            {t.rich(animals === "any" ? "elsewhereAny" : "elsewhereWild", {
              call,
            })}
          </p>
          {animals === "any" ? (
            <p className="mt-3" data-noread>
              <CallButton
                number={ANIMAL_SHORT_CODE.number}
                label={t("call", { number: ANIMAL_SHORT_CODE.number })}
              />
            </p>
          ) : null}
        </>
      )}
      <p className="mt-3 text-sm text-ink-muted" data-noread>
        {t("checked", { date: checked })}
      </p>
    </div>
  );
}
