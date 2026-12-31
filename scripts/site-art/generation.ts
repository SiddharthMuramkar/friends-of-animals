/**
 * What generate.ts does, apart from the command line and the real models:
 * reads a piece's prompts from pieces.md, prices a call, keeps the spending
 * record and makes one picture or video into .art-staging.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import {
  experimental_generateVideo as generateVideo,
  generateImage,
  type ImageModel,
} from "ai";
import { z } from "zod";

export const IMAGE_MODEL = "openai/gpt-image-2.5-sunburst";
export const VIDEO_MODEL = "bytedance/seedance-2.0-mini";
/** Nobody can raise the cap past this without changing the code. */
export const MAX_CAP_USD = 20;

const QUALITIES = ["low", "medium", "high", "xhigh"] as const;
export type Quality = (typeof QUALITIES)[number];
export const isQuality = (q: string): q is Quality =>
  (QUALITIES as readonly string[]).includes(q);

const name = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/**
 * Pictures a step starts from: another step's result ("start"), or a drawing
 * the site has ("site:living-cat", its last frame).
 */
const reference = z.string().regex(/^(site:)?[a-z0-9]+(-[a-z0-9]+)*$/);

const stepSchema = z.discriminatedUnion("make", [
  z.strictObject({
    name,
    make: z.literal("image"),
    references: z.array(reference),
    background: z.enum(["opaque", "transparent"]),
  }),
  z.strictObject({
    name,
    make: z.literal("video"),
    first: reference,
    last: reference.optional(),
    seconds: z.int().min(4).max(8),
    /** Square, so a keyframe fills it. */
    side: z.union([z.literal(640), z.literal(960)]),
  }),
]);
export type Step = z.infer<typeof stepSchema> & { prompt: string };

const pieceSchema = z.strictObject({
  title: z.string().min(1),
  whyChosen: z.string().min(1).max(160),
  steps: z.array(stepSchema).min(1),
  /** The manifest entry for build.ts, but for its id, files and meta. */
  build: z.looseObject({
    folder: z.string(),
    kind: z.enum(["sticker", "living"]),
    source: z.looseObject({ type: z.enum(["image", "video", "poses"]) }),
  }),
});
export type Piece = Omit<z.infer<typeof pieceSchema>, "steps"> & {
  id: string;
  steps: Step[];
};

/**
 * The pieces in pieces.md: under each `## <id>`, one ```json block of
 * settings and one ```text <step> block per step with its prompt, word for
 * word as sent.
 */
export function parsePieces(markdown: string): Piece[] {
  return markdown
    .split(/^## /m)
    .slice(1)
    .flatMap((section) => {
      const id = section.slice(0, section.indexOf("\n")).trim();
      const settings = /^```json\n([\s\S]*?)^```$/m.exec(section)?.[1];
      if (!settings) return [];
      const prompts = new Map(
        [...section.matchAll(/^```text (\S+)\n([\s\S]*?)^```$/gm)].map((m) => [
          m[1]!,
          m[2]!.trim().replaceAll(/\s*\n\s*/g, " "),
        ])
      );
      const piece = pieceSchema.parse(JSON.parse(settings));
      const steps = piece.steps.map((step) => {
        const prompt = prompts.get(step.name);
        if (!prompt) throw new Error(`${id}: no prompt for "${step.name}"`);
        return { ...step, prompt };
      });
      return [{ ...piece, id: name.parse(id), steps }];
    });
}

/**
 * The most a call can cost, in US dollars, rounded up a little: what is set
 * aside before it is made. List prices read on 2026-12-30: a square picture
 * is $0.006 (low), $0.013, $0.053 or $0.094 (xhigh) and about $0.05 for each
 * picture sent along; video is $3.50 per million tokens, and has
 * width x height x 24 x seconds / 1024 of them.
 */
export function mostItCosts(step: Step, quality: Quality): number {
  if (step.make === "video") {
    const tokens = (step.side * step.side * 24 * step.seconds) / 1024;
    return Math.ceil(((tokens * 3.5) / 1e6) * 1.2 * 100) / 100;
  }
  const drawn = { low: 0.02, medium: 0.03, high: 0.08, xhigh: 0.12 }[quality];
  return Math.round((drawn + 0.06 * step.references.length) * 100) / 100;
}

const callSchema = z.strictObject({
  at: z.string(),
  id: z.string(),
  step: z.string(),
  model: z.string(),
  file: z.string(),
  prompt: z.string(),
  references: z.array(z.string()),
  /** Set aside before the call; counts until the real cost is known. */
  reserved: z.number().nonnegative(),
  cost: z.number().nonnegative().nullable(),
  generationId: z.string().nullable(),
  made: z.boolean(),
});
export type Call = z.infer<typeof callSchema>;

const record = (staging: string) => path.join(staging, "spend.json");

/** Every call so far. An unreadable record stops everything: it is the cap. */
export function readCalls(staging: string): Call[] {
  if (!existsSync(record(staging))) return [];
  return z
    .array(callSchema)
    .parse(JSON.parse(readFileSync(record(staging), "utf8")));
}

const writeCalls = (staging: string, calls: readonly Call[]) =>
  writeFileSync(record(staging), `${JSON.stringify(calls, null, 2)}\n`);

export const spent = (calls: readonly Call[]): number =>
  calls.reduce((sum, c) => sum + (c.cost ?? c.reserved), 0);

/** `<staging>/<id>/<step>-<n>.<png|mp4>`; `n` counts the tries. */
const tryPath = (id: string, step: Step, n: number) =>
  `${id}/${step.name}-${n}.${step.make === "video" ? "mp4" : "png"}`;

/** The numbers of a step's tries that are in the staging folder. */
function triesOf(staging: string, id: string, step: Step): number[] {
  const dir = path.join(staging, id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const m = /^(.+)-(\d+)\.(png|mp4)$/.exec(f);
    return m?.[1] === step.name ? [Number(m[2])] : [];
  });
}

/** A step's try number `n`, or its latest one. */
export function madeFile(
  staging: string,
  id: string,
  step: Step,
  n?: number
): string {
  const tries = triesOf(staging, id, step);
  const chosen = n ?? Math.max(0, ...tries);
  if (!tries.includes(chosen))
    throw new Error(`make "${step.name}" for ${id} first`);
  return tryPath(id, step, chosen);
}

type Models = {
  image: ImageModel;
  video: Parameters<typeof generateVideo>[0]["model"];
};

export type Request = {
  piece: Piece;
  step: Step;
  quality: Quality;
  /** For this folder's whole record, not for one call. */
  cap: number;
  /** Tries to start from, by step name; the latest otherwise. */
  use?: Record<string, number>;
  /** Public addresses to send in place of a reference's file, by name. */
  urls?: Record<string, string>;
};

export type Deps = {
  staging: string;
  models: Models;
  /** A drawing the site has, as a keyframe (toCanvas). */
  siteDrawing: (id: string) => Promise<Buffer>;
  now: () => Date;
};

/**
 * The gateway's own record of a call: its id, and its cost in US dollars. No
 * cost, or a cost of nothing, tells us nothing: what was set aside stays.
 */
function gatewayFacts(metadata: unknown): Pick<Call, "cost" | "generationId"> {
  const { gateway } = z
    .object({
      gateway: z
        .object({
          cost: z.coerce.number().nonnegative().nullish().catch(null),
          generationId: z.string().nullish().catch(null),
        })
        .nullish(),
    })
    .catch({ gateway: null })
    .parse(metadata);
  return {
    cost: gateway?.cost || null,
    generationId: gateway?.generationId ?? null,
  };
}

/**
 * Makes one picture or video, and records it. The most it can cost is set
 * aside in the record before the call: a call that fails, or whose cost the
 * gateway doesn't tell, keeps counting in full. Never retries.
 */
export async function make(req: Request, deps: Deps): Promise<Call> {
  const { piece, step, quality, cap } = req;
  const { staging } = deps;
  if (!(cap > 0 && cap <= MAX_CAP_USD))
    throw new Error(`the cap must be above $0 and at most $${MAX_CAP_USD}`);

  const names =
    step.make === "image"
      ? step.references
      : [step.first, ...(step.last ? [step.last] : [])];
  const pictures = await Promise.all(
    names.map(async (ref) => {
      const url = req.urls?.[ref];
      if (url) return url;
      if (ref.startsWith("site:")) return deps.siteDrawing(ref.slice(5));
      const from = piece.steps.find((s) => s.name === ref);
      if (!from) throw new Error(`${piece.id}: no step called "${ref}"`);
      const file = madeFile(staging, piece.id, from, req.use?.[ref]);
      return readFileSync(path.join(staging, file));
    })
  );

  mkdirSync(path.join(staging, piece.id), { recursive: true });
  // Two runs at once would each miss what the other sets aside.
  const lock = path.join(staging, "spend.lock");
  try {
    closeSync(openSync(lock, "wx"));
  } catch {
    throw new Error(
      `another run is going; if none is, one was cut off: delete ${lock}`
    );
  }
  try {
    const calls = readCalls(staging);
    const reserved = mostItCosts(step, quality);
    const after = spent(calls) + reserved;
    if (after > cap)
      throw new Error(
        `stopped: $${spent(calls).toFixed(2)} is spent or set aside, and this could cost $${reserved.toFixed(2)}, past the cap of $${cap.toFixed(2)}`
      );
    // A failed call has a number but no file; a file put there by hand has a
    // number but no call. Neither is ever written over.
    const n = Math.max(
      calls.filter((c) => c.id === piece.id && c.step === step.name).length,
      ...triesOf(staging, piece.id, step)
    );
    const call: Call = {
      at: deps.now().toISOString(),
      id: piece.id,
      step: step.name,
      model: step.make === "video" ? VIDEO_MODEL : IMAGE_MODEL,
      file: tryPath(piece.id, step, n + 1),
      prompt: step.prompt,
      references: names,
      reserved,
      cost: null,
      generationId: null,
      made: false,
    };
    writeCalls(staging, [...calls, call]);

    const { bytes, metadata } = await draw(step, quality, pictures, deps);
    const done = { ...call, ...gatewayFacts(metadata), made: true };
    // The record first: a full disk must not hide what was spent.
    writeCalls(staging, [...calls, done]);
    writeFileSync(path.join(staging, call.file), bytes);
    return done;
  } finally {
    rmSync(lock);
  }
}

async function draw(
  step: Step,
  quality: Quality,
  pictures: (Buffer | string)[],
  { models }: Deps
): Promise<{ bytes: Uint8Array; metadata: unknown }> {
  if (step.make === "image") {
    const { image, providerMetadata } = await generateImage({
      model: models.image,
      prompt: pictures.length
        ? { images: pictures, text: step.prompt }
        : step.prompt,
      n: 1,
      size: "1024x1024",
      maxRetries: 0,
      providerOptions: {
        openai: {
          quality,
          background: step.background,
          output_format: "png",
        },
      },
    });
    return { bytes: image.uint8Array, metadata: providerMetadata };
  }
  const [first, last] = pictures;
  const { video, providerMetadata } = await generateVideo({
    model: models.video,
    prompt: step.prompt,
    frameImages: [
      { image: first!, frameType: "first_frame" },
      ...(last ? [{ image: last, frameType: "last_frame" as const }] : []),
    ],
    n: 1,
    aspectRatio: "1:1",
    resolution: `${step.side}x${step.side}`,
    duration: step.seconds,
    generateAudio: false,
    maxRetries: 0,
  });
  return { bytes: video.uint8Array, metadata: providerMetadata };
}

/** The verdict of the rubric's judges on the try that was chosen. */
export type Verdict = { judges: number; mean: number };

/**
 * The entry build.ts reads, for the tries that were chosen: the art.json
 * record (prompts, models, generation ids, review) comes from the calls that
 * made them.
 */
export function manifestEntry(
  piece: Piece,
  staging: string,
  { judges, mean }: Verdict,
  use: Record<string, number> = {},
  pick?: number[]
) {
  if (judges < 3 || mean < 4 || mean > 5)
    throw new Error("a piece needs three judges or more and a mean of 4 to 5");
  const calls = readCalls(staging);
  const chosen = piece.steps.map((step) => {
    const file = madeFile(staging, piece.id, step, use[step.name]);
    const call = calls.find((c) => c.file === file && c.made);
    if (!call) throw new Error(`${file} is not in the spending record`);
    if (!call.generationId)
      throw new Error(`${file} has no generation id in the spending record`);
    return { step, call: { ...call, generationId: call.generationId } };
  });
  const video = chosen.find(({ step }) => step.make === "video");
  const last = chosen.at(-1)!;
  const { source, ...build } = piece.build;
  const drawings = chosen.filter(({ step }) => step.make === "image");
  return {
    id: piece.id,
    ...build,
    source: {
      ...source,
      ...(source.type === "poses"
        ? { paths: drawings.map(({ call }) => call.file) }
        : { path: last.call.file }),
      ...(pick && { pick }),
    },
    meta: {
      title: piece.title,
      alt: null,
      decorative: true,
      tool: "AI Gateway",
      model: IMAGE_MODEL,
      video: video ? VIDEO_MODEL : null,
      flowId: null,
      generationIds: chosen.map(({ call }) => call.generationId),
      prompt:
        chosen.length === 1
          ? last.call.prompt
          : chosen
              .map(({ step, call }) => `${label(step.name)}: ${call.prompt}`)
              .join(" "),
      generatedAt: last.call.at.slice(0, 10),
      digitalSourceType: "trainedAlgorithmicMedia",
      review: {
        method: "rubric-panel",
        judges,
        mean,
        gatesPassed: true,
        humanReviewer: null,
      },
      whyChosen: piece.whyChosen,
    },
  };
}

/** "tongue-out" -> "Tongue out", as art.json's prompts are labelled. */
const label = (step: string) =>
  step.charAt(0).toUpperCase() + step.slice(1).replaceAll("-", " ");
