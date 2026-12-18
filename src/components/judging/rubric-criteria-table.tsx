import { TableScroller } from "@/components/site/table-scroller";

export type RubricCriteriaRow = {
  label: string;
  description: string;
  /** Already formatted, e.g. "40%". */
  weight: string;
  /** Already formatted, e.g. "0 to 10". */
  scores: string;
};

/**
 * A rubric's criteria as a table: what judges look for, its share of the
 * score and its score range. Used by the admin rubric pages and the
 * coordinators' judging guide. Labels come in already translated.
 */
export function RubricCriteriaTable({
  id,
  caption,
  headings,
  rows,
}: {
  /** Unique on the page; the caption's id is built from it. */
  id: string;
  caption: string;
  headings: {
    label: string;
    description: string;
    weight: string;
    scores: string;
  };
  rows: RubricCriteriaRow[];
}) {
  const captionId = `${id}-caption`;
  return (
    <TableScroller captionId={captionId}>
      <table
        // oxlint-disable-next-line jsx-a11y/no-redundant-roles -- preserve table role in WebKit when rows stack on phones
        role="table"
        className="w-full border-collapse text-left sm:min-w-xl"
      >
        <caption id={captionId} className="sr-only">
          {caption}
        </caption>
        <thead className="max-sm:sr-only print:not-sr-only print:table-header-group">
          <tr className="border-b-2 border-border">
            <th scope="col" className="px-4 py-3 font-semibold text-ink">
              {headings.label}
            </th>
            <th scope="col" className="px-4 py-3 font-semibold text-ink">
              {headings.description}
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-right font-semibold text-ink"
            >
              {headings.weight}
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-right font-semibold text-ink"
            >
              {headings.scores}
            </th>
          </tr>
        </thead>
        <tbody className="max-sm:block print:table-row-group">
          {rows.map((row) => (
            <tr
              key={row.label}
              className="border-b border-border last:border-b-0 max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:gap-y-0.5 max-sm:p-3 print:table-row print:p-0"
            >
              <th
                scope="row"
                className="px-4 py-3 align-top font-semibold text-ink max-sm:col-span-2 max-sm:block max-sm:p-0 print:table-cell print:px-4 print:py-3"
              >
                {row.label}
              </th>
              <td className="px-4 py-3 align-top text-ink-muted max-sm:col-span-2 max-sm:block max-sm:p-0 max-sm:pb-1.5 max-sm:text-sm print:table-cell print:px-4 print:py-3">
                {row.description}
              </td>
              <td className="px-4 py-3 text-right align-top text-ink tabular-nums max-sm:block max-sm:p-0 max-sm:text-left max-sm:text-sm print:table-cell print:px-4 print:py-3 print:text-right">
                <span className="block text-xs font-medium text-ink-muted sm:hidden print:hidden">
                  {headings.weight}
                </span>{" "}
                {row.weight}
              </td>
              <td className="px-4 py-3 text-right align-top text-ink tabular-nums max-sm:block max-sm:p-0 max-sm:text-left max-sm:text-sm sm:whitespace-nowrap print:table-cell print:px-4 print:py-3 print:text-right print:whitespace-nowrap">
                <span className="block text-xs font-medium text-ink-muted sm:hidden print:hidden">
                  {headings.scores}
                </span>{" "}
                {row.scores}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroller>
  );
}
