import type { ReactNode } from "react";

import { QuoteFigure } from "@/components/showcase/quote-figure";
import { PostPhoto } from "@/components/showcase/post-image";
import { TileMarker } from "@/components/site/tile";
import type { QuoteId } from "@/content/quotes";
import type { Inline } from "@/content/stories";
import { WHAT_YOU_CAN_DO_TITLE, headingAnchors } from "@/content/stories/text";
import { cn } from "@/lib/utils";
import type {
  PostBlockView,
  PostBodyView,
} from "@/server/modules/cms/domain/post-view";

const OPEN_QUOTE = "“";
const CLOSE_QUOTE = "”";

function Inlines({ text }: { text: Inline[] }) {
  return text.map((i, k): ReactNode => {
    if (typeof i === "string") return i;
    if ("em" in i) return <em key={k}>{i.em}</em>;
    if ("strong" in i) return <strong key={k}>{i.strong}</strong>;
    if ("link" in i)
      return (
        <a key={k} href={i.href}>
          {i.link}
        </a>
      );
    return null;
  });
}

function Box({
  block,
}: {
  block: Extract<PostBlockView, { type: "callout" }>;
}) {
  const actions = block.title === WHAT_YOU_CAN_DO_TITLE;
  return (
    <aside
      className={cn(
        "rounded-3xl border-2 p-5 sm:p-7",
        actions
          ? "border-green-700 bg-success-bg dark:border-green-400"
          : "border-border-strong bg-surface-muted"
      )}
    >
      {block.title ? (
        <h2 className="m-0! flex items-center gap-2.5 font-display text-h4! leading-tight">
          <TileMarker hue={actions ? "green" : "yellow"} />
          {block.title}
        </h2>
      ) : null}
      {actions ? (
        <ol className="mt-4 list-none! space-y-3 ps-0!">
          {block.body.map((text, k) => (
            <li key={k} className="flex gap-3">
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-[22%] bg-green-500 font-display font-bold text-neutral-900"
              >
                {k + 1}
              </span>
              <span className="min-w-0 pt-0.5">
                <Inlines text={text} />
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="mt-3 space-y-3">
          {block.body.map((text, k) => (
            <p key={k}>
              <Inlines text={text} />
            </p>
          ))}
        </div>
      )}
    </aside>
  );
}

function BlockView({
  block,
  anchor,
}: {
  block: PostBlockView;
  anchor?: string;
}) {
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <Inlines text={block.text} />
        </p>
      );
    case "heading": {
      const H = block.level === 2 ? "h2" : "h3";
      return (
        <H id={anchor} className="text-(--section-heading,var(--ink))">
          {block.text}
        </H>
      );
    }
    case "list": {
      const L = block.style === "number" ? "ol" : "ul";
      return (
        <L>
          {block.items.map((text, k) => (
            <li key={k}>
              <Inlines text={text} />
            </li>
          ))}
        </L>
      );
    }
    case "quote":
      return (
        <div className="my-10! [&_blockquote]:border-0 [&_blockquote]:ps-0">
          <QuoteFigure id={block.quoteId as QuoteId} hue="yellow" size="md" />
        </div>
      );
    case "sourceQuote":
      return (
        <figure className="my-8! border-s-4 border-yellow-500 ps-5">
          <blockquote className="border-0! ps-0!">
            <p className="font-display text-h4 leading-snug font-semibold">
              {OPEN_QUOTE}
              {block.text}
              {CLOSE_QUOTE}
            </p>
          </blockquote>
          <figcaption className="mt-2 text-sm text-ink-muted">
            {block.attribution}
          </figcaption>
        </figure>
      );
    case "image":
      return (
        <PostPhoto
          image={block.image}
          caption={block.caption}
          sizes="(min-width: 768px) 680px, 92vw"
        />
      );
    case "callout":
      return <Box block={block} />;
  }
}

/** The article's blocks. */
export function ArticleBodyView({
  body,
  id,
}: {
  body: PostBodyView;
  id: string;
}) {
  const anchors = headingAnchors(body.blocks);
  return (
    <div id={id} className="prose-foa">
      {body.blocks.map((block, i) => (
        <BlockView key={i} block={block} anchor={anchors[i]} />
      ))}
    </div>
  );
}
