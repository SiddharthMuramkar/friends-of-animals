/**
 * Makes new site art through Vercel AI Gateway, one picture or video at a
 * time, from the prompts in pieces.md. It writes only to .art-staging
 * (git-ignored), and without --spend it calls nothing: it prints the prompt,
 * the pictures it would send and the most the call can cost.
 *
 *   pnpm art:generate                                  # what there is to make
 *   pnpm art:generate <id> <step>                      # show, don't make
 *   pnpm art:generate <id> <step> --cap 20 --spend     # make it, for money
 *     --quality low|medium|high|xhigh   pictures only; high if left out
 *     --use <step>=<n>                  start from try n of a step, not the latest
 *     --url <reference>=<https url>     send an address in place of the file
 *   pnpm art:generate <id> references                  # write the site drawings it sends
 *   pnpm art:generate <id> manifest --judges 3 --mean 4.5 --gates-passed
 *     --use <step>=<n>  --pick 0,14,22  the tries, and the video frames, chosen
 *
 * --cap is for everything this folder's spend.json has recorded, not for one
 * call. AI_GATEWAY_API_KEY comes from the environment or .env.local.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { gateway } from "ai";
import sharp from "sharp";
import { z } from "zod";

import { loadEnvFiles } from "../load-env";
import {
  IMAGE_MODEL,
  isQuality,
  make,
  manifestEntry,
  mostItCosts,
  parsePieces,
  readCalls,
  spent,
  VIDEO_MODEL,
} from "./generation";
import { toCanvas, toRgba } from "./lib";

const ROOT = path.resolve(import.meta.dirname, "../..");
const STAGING = process.env.ART_STAGING ?? path.join(ROOT, ".art-staging");
const ART = path.join(ROOT, "src/assets/site-art");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    spend: { type: "boolean", default: false },
    cap: { type: "string" },
    quality: { type: "string", default: "high" },
    use: { type: "string", multiple: true, default: [] },
    url: { type: "string", multiple: true, default: [] },
    judges: { type: "string" },
    mean: { type: "string" },
    "gates-passed": { type: "boolean", default: false },
    pick: { type: "string" },
  },
});

const pieces = parsePieces(
  readFileSync(path.join(import.meta.dirname, "pieces.md"), "utf8")
);
const pairs = (list: string[]) =>
  Object.fromEntries(
    list.map((each) => {
      const at = each.indexOf("=");
      if (at < 1) throw new Error(`"${each}" is not <name>=<value>`);
      return [each.slice(0, at), each.slice(at + 1)] as const;
    })
  );
const use = Object.fromEntries(
  Object.entries(pairs(values.use)).map(([k, v]) => [
    k,
    z.coerce.number().int().positive().parse(v),
  ])
);
const urls = pairs(values.url);
for (const url of Object.values(urls)) z.httpUrl().parse(url);

/** A registered drawing (a strip's last frame) as a keyframe. */
async function siteDrawing(id: string): Promise<Buffer> {
  const all = z
    .array(
      z.looseObject({
        id: z.string(),
        file: z.string(),
        width: z.number(),
        height: z.number(),
        frames: z.number().nullable(),
      })
    )
    .parse(JSON.parse(readFileSync(path.join(ART, "art.json"), "utf8")));
  const art = all.find((a) => a.id === id);
  if (!art) throw new Error(`the site has no drawing called ${id}`);
  const { width, height, frames } = art;
  return toCanvas(
    await toRgba(
      sharp(path.join(ART, art.file)).extract({
        left: width * ((frames ?? 1) - 1),
        top: 0,
        width,
        height,
      })
    )
  );
}

const dollars = (n: number) => `$${n.toFixed(2)}`;
const [id, stepName] = positionals;
const piece = pieces.find((p) => p.id === id);
const step = piece?.steps.find((s) => s.name === stepName);

if (!piece) {
  for (const p of pieces)
    console.log(`${p.id}: ${p.steps.map((s) => s.name).join(", ")}`);
  console.log(`Spent or set aside: ${dollars(spent(readCalls(STAGING)))}`);
  if (id) process.exitCode = 2;
} else if (stepName === "references") {
  const names = new Set(
    piece.steps.flatMap((s) =>
      s.make === "image" ? s.references : [s.first, s.last ?? s.first]
    )
  );
  mkdirSync(path.join(STAGING, piece.id), { recursive: true });
  for (const ref of names) {
    if (!ref.startsWith("site:")) continue;
    const file = path.join(STAGING, piece.id, `from-${ref.slice(5)}.png`);
    writeFileSync(file, await siteDrawing(ref.slice(5)));
    console.log(file);
  }
} else if (stepName === "manifest") {
  if (!values["gates-passed"])
    throw new Error("a piece that fails any gate in the README doesn't ship");
  const entry = manifestEntry(
    piece,
    STAGING,
    { judges: Number(values.judges), mean: Number(values.mean) },
    use,
    values.pick?.split(",").map((n) => z.coerce.number().int().min(0).parse(n))
  );
  const file = path.join(STAGING, "manifest.json");
  const manifest = existsSync(file)
    ? z
        .array(z.looseObject({ id: z.string() }))
        .parse(JSON.parse(readFileSync(file, "utf8")))
    : [];
  const rest = manifest.filter((e) => e.id !== piece.id);
  writeFileSync(file, `${JSON.stringify([...rest, entry], null, 2)}\n`);
  console.log(`${file}: ${piece.id} added. Next: pnpm art:build ${piece.id}`);
} else if (!step) {
  throw new Error(
    `${piece.id} has: ${piece.steps.map((s) => s.name).join(", ")}`
  );
} else {
  const { quality } = values;
  if (!isQuality(quality)) throw new Error(`no such quality: ${quality}`);
  const sent =
    step.make === "image"
      ? step.references
      : [step.first, ...(step.last ? [step.last] : [])];
  console.log(`${piece.id}, ${step.name} (${step.make})\n\n${step.prompt}\n`);
  console.log(`Sent with it: ${sent.join(", ") || "nothing"}`);
  console.log(`Costs at most: ${dollars(mostItCosts(step, quality))}`);
  if (!values.spend) {
    console.log("Nothing was called. Add --cap <dollars> --spend to make it.");
  } else {
    if (!values.cap) throw new Error("--spend needs --cap <dollars>");
    loadEnvFiles();
    if (!process.env.AI_GATEWAY_API_KEY)
      throw new Error("AI_GATEWAY_API_KEY is not set");
    const call = await make(
      { piece, step, quality, cap: Number(values.cap), use, urls },
      {
        staging: STAGING,
        models: {
          image: gateway.image(IMAGE_MODEL),
          video: gateway.video(VIDEO_MODEL),
        },
        siteDrawing,
        now: () => new Date(),
      }
    );
    console.log(
      `${path.join(STAGING, call.file)}\nCost: ${call.cost === null ? `not told; ${dollars(call.reserved)} stays set aside` : dollars(call.cost)}. In all: ${dollars(spent(readCalls(STAGING)))}`
    );
  }
}
