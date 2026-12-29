import { ChevronDown, OctagonAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { clsx } from "clsx";

import { inputBaseStyles } from "./text-field";

type SelectFieldProps = Omit<
  ComponentProps<"select">,
  "id" | "children" | "aria-invalid"
> & {
  /** Also the stem of the error's id. Unique on the page. */
  id: string;
  name: string;
  label: ReactNode;
  options: { value: string; label: string }[];
  /** Optional first empty option asking for a choice; omit when a value is always selected. */
  placeholder?: string;
  /** Shown above the select and read out with it; marks it invalid. */
  error?: ReactNode;
};

/**
 * A labelled native select, styled like the form kit's TextField, with an
 * optional error tied to it with aria-describedby.
 */
export function SelectField({
  id,
  label,
  options,
  placeholder,
  error,
  className,
  "aria-describedby": describedBy,
  ...select
}: SelectFieldProps) {
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={clsx("flex min-w-0 flex-col gap-2", className)}>
      <label htmlFor={id} className="font-semibold text-ink wrap-anywhere">
        {label}
      </label>
      {error ? (
        <p
          id={errorId}
          className="flex min-w-0 items-start gap-2 font-semibold text-danger"
        >
          <OctagonAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{error}</span>
        </p>
      ) : null}
      <div className="relative min-w-0">
        <select
          {...select}
          id={id}
          aria-describedby={
            [describedBy, errorId].filter(Boolean).join(" ") || undefined
          }
          aria-invalid={error ? true : undefined}
          className={clsx(inputBaseStyles, "appearance-none pe-11")}
        >
          {placeholder !== undefined ? (
            <option value="">{placeholder}</option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute end-4 top-1/2 size-5 -translate-y-1/2 text-ink-muted"
        />
      </div>
    </div>
  );
}
