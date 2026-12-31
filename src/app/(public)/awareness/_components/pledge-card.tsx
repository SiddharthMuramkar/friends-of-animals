"use client";

import { Download, Share2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { buttonStyles } from "@/components/site/button-styles";
import { clsx } from "clsx";

import type { CardText } from "./pledge-draw";
import {
  CARD,
  cleanName,
  PLEDGE_FIELDS,
  PLEDGE_PRIVACY_ID,
} from "./pledge-text";

export type PledgeOption = { id: string; label: string };

export type PledgeLabels = {
  name: string;
  nameHint: string;
  animal: string;
  promise: string;
  preview: string;
  download: string;
  share: string;
  preparing: string;
  exportFailed: string;
  privacy: string;
  cardTitle: string;
  /** Contains "{name}". */
  cardWithName: string;
  cardNoName: string;
  /** Contains "{animal}". */
  cardNeighbour: string;
  cardQuote: string;
  cardQuoteSource: string;
  shareTitle: string;
  shareText: string;
};

const { width: W, height: H } = CARD;
const FILE_NAME = "foa-kindness-pledge.png";
const PNG = "image/png";

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: file.name,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * The kindness pledge card: a first name (optional), a street neighbour and a
 * promise, drawn on a canvas and saved as a PNG on the device. Nothing is sent
 * or stored.
 */
export function PledgeCard({
  animals,
  promises,
  labels,
  children,
}: {
  animals: PledgeOption[];
  promises: PledgeOption[];
  labels: PledgeLabels;
  /** The fields: PledgeFields, with the same options. */
  children: ReactNode;
}) {
  const [{ name, animal, promise }, setPicked] = useState({
    name: "",
    animal: animals[0]!.id,
    promise: promises[0]!.id,
  });
  const [prepared, setPrepared] = useState<{
    card: CardText;
    file: File | null;
    canShare: boolean;
  } | null>(null);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // The fields are server HTML and may already be filled in: read them now,
  // then on every change.
  useEffect(() => {
    const fields = fieldsRef.current;
    if (!fields) return;
    const value = (selector: string) =>
      fields.querySelector<HTMLInputElement>(selector)?.value ?? "";
    const read = () =>
      setPicked({
        name: value(`[name="${PLEDGE_FIELDS.name}"]`),
        animal: value(`[name="${PLEDGE_FIELDS.animal}"]:checked`),
        promise: value(`[name="${PLEDGE_FIELDS.promise}"]:checked`),
      });
    read();
    fields.addEventListener("input", read);
    return () => fields.removeEventListener("input", read);
  }, []);

  const clean = cleanName(name);
  const lead = clean
    ? labels.cardWithName.replace("{name}", clean)
    : labels.cardNoName;
  const promiseText = promises.find((p) => p.id === promise)!.label;
  const neighbour = labels.cardNeighbour.replace(
    "{animal}",
    animals.find((a) => a.id === animal)!.label
  );

  const summary = `${labels.cardTitle}. ${lead} ${promiseText}. ${neighbour}.`;
  const card = useMemo<CardText>(
    () => ({
      title: labels.cardTitle,
      lead,
      promise: `${promiseText}.`,
      neighbour,
      quote: labels.cardQuote,
      source: labels.cardQuoteSource,
    }),
    [
      labels.cardTitle,
      lead,
      promiseText,
      neighbour,
      labels.cardQuote,
      labels.cardQuoteSource,
    ]
  );
  // Tie the file to the text that produced it, not just the last completed
  // blob. The export becomes unavailable on the very render that edits it.
  const file = prepared?.card === card ? prepared.file : null;
  const failed = prepared?.card === card && !prepared.file;

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    let current = true;
    const fail = () => {
      if (current) setPrepared({ card, file: null, canShare: false });
    };
    void import("./pledge-draw")
      .then(({ drawCard }) => drawCard(c, card, () => current))
      .then((drawn) => {
        if (!current) return;
        if (!drawn) return fail();
        // Prepare the PNG now: an await before navigator.share() can cost the
        // tap's user activation on Safari.
        c.toBlob((blob) => {
          if (!current) return;
          if (!blob) return fail();
          const file = new File([blob], FILE_NAME, { type: PNG });
          let canShare = false;
          try {
            canShare = navigator.canShare?.({ files: [file] }) ?? false;
          } catch {
            // Download is still available if the share API is restricted.
          }
          setPrepared({ card, file, canShare });
        }, PNG);
      })
      .catch(fail);
    return () => {
      current = false;
    };
  }, [card]);

  async function share() {
    if (!file) return;
    try {
      await navigator.share({
        files: [file],
        title: labels.shareTitle,
        text: labels.shareText,
      });
    } catch (err) {
      if ((err as DOMException).name !== "AbortError") saveFile(file);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-12">
      {/* These fields are local-only, not a form that could send the name
          to the server when Enter is pressed before hydration. */}
      <div ref={fieldsRef} className="space-y-5 sm:space-y-8">
        {children}
      </div>

      <div className="lg:sticky lg:top-24 lg:self-start">
        <p className="font-semibold text-ink">{labels.preview}</p>
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          aria-hidden="true"
          className="mt-3 block aspect-4/5 h-auto w-full rounded-3xl bg-[#FEFAF2] shadow-warm max-sm:mx-auto max-sm:max-w-60"
        />
        <p className="sr-only" aria-live="polite">
          {summary}
        </p>
        <div className="mt-3.5 flex flex-wrap gap-3 sm:mt-5">
          <button
            type="button"
            aria-disabled={!file}
            onClick={() => file && saveFile(file)}
            className={clsx(
              buttonStyles(),
              "flex-wrap aria-disabled:opacity-60"
            )}
          >
            <Download aria-hidden="true" />
            {labels.download}
          </button>
          {prepared?.canShare ? (
            <button
              type="button"
              aria-disabled={!file}
              onClick={share}
              className={clsx(
                buttonStyles({ variant: "secondary" }),
                "flex-wrap aria-disabled:opacity-60"
              )}
            >
              <Share2 aria-hidden="true" />
              {labels.share}
            </button>
          ) : null}
        </div>
        {failed ? (
          <output className="mt-3 block text-sm text-danger">
            {labels.exportFailed}
          </output>
        ) : !file ? (
          <p className="mt-3 text-sm text-ink-muted">{labels.preparing}</p>
        ) : null}
        <p id={PLEDGE_PRIVACY_ID} className="mt-3 text-sm text-ink-muted">
          {labels.privacy}
        </p>
      </div>
    </div>
  );
}
