import { clsx } from "clsx";

import type { PledgeLabels, PledgeOption } from "./pledge-card";
import { PLEDGE_FIELDS, PLEDGE_PRIVACY_ID } from "./pledge-text";

/**
 * What the visitor fills in for the pledge card. Plain server HTML, so on a
 * slow phone it works before any script loads; pledge-card.tsx reads it.
 */
export function PledgeFields({
  animals,
  promises,
  labels,
}: {
  animals: readonly PledgeOption[];
  promises: readonly PledgeOption[];
  labels: Pick<PledgeLabels, "name" | "nameHint" | "animal" | "promise">;
}) {
  const chip =
    "inline-flex min-h-11 cursor-pointer items-center border-2 border-border-strong bg-surface px-3 font-semibold text-ink transition-[color,background-color,border-color,filter,scale] hover:border-ink active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.98] has-checked:border-teal-700 has-checked:bg-teal-700 has-checked:text-white has-checked:active:brightness-95 dark:has-checked:active:brightness-110 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus max-sm:text-sm sm:px-4";

  return (
    <>
      <div>
        <label htmlFor="pledge-name" className="block font-semibold text-ink">
          {labels.name}
        </label>
        <p id="pledge-hint" className="mt-1 text-sm text-ink-muted">
          {labels.nameHint}
        </p>
        <input
          id="pledge-name"
          name={PLEDGE_FIELDS.name}
          aria-describedby={`pledge-hint ${PLEDGE_PRIVACY_ID}`}
          maxLength={30}
          autoComplete="off"
          spellCheck={false}
          className="mt-2 block min-h-12 w-full max-w-sm rounded-2xl border-2 border-border-strong bg-surface px-4 text-lead text-ink focus-visible:border-ink"
        />
      </div>

      <fieldset className="min-w-0">
        <legend className="font-semibold text-ink">{labels.animal}</legend>
        <div className="mt-2 flex flex-wrap gap-1.5 sm:mt-3 sm:gap-2">
          {animals.map((a, index) => (
            <label key={a.id} className={clsx(chip, "rounded-full")}>
              <input
                type="radio"
                name={PLEDGE_FIELDS.animal}
                value={a.id}
                defaultChecked={index === 0}
                className="sr-only"
              />
              {a.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="@container/pledge min-w-0">
        <legend className="font-semibold text-ink">{labels.promise}</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 max-sm:@min-[20rem]/pledge:grid-cols-2 sm:mt-3 sm:grid-cols-2">
          {promises.map((p, index) => (
            <label
              key={p.id}
              className={clsx(
                chip,
                "min-w-0 rounded-2xl py-2 leading-snug wrap-anywhere"
              )}
            >
              <input
                type="radio"
                name={PLEDGE_FIELDS.promise}
                value={p.id}
                defaultChecked={index === 0}
                className="sr-only"
              />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
