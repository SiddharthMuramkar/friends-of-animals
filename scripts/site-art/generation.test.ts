import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { MockImageModelV4, MockVideoModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ART_FOLDERS, SITE_ART_IDS, artSchema } from "../../src/lib/art/art";
import { PLANNED_ART_IDS } from "../../src/lib/art/planned";
import {
  type Deps,
  type Piece,
  type Request,
  make,
  manifestEntry,
  mostItCosts,
  parsePieces,
  readCalls,
  spent,
} from "./generation";

const pieces = parsePieces(
  readFileSync(path.join(import.meta.dirname, "pieces.md"), "utf8")
);
const pieceOf = (id: string): Piece => {
  const piece = pieces.find((p) => p.id === id);
  if (!piece) throw new Error(`no piece ${id}`);
  return piece;
};
const stepOf = (piece: Piece, name: string) => {
  const step = piece.steps.find((s) => s.name === name);
  if (!step) throw new Error(`no step ${name}`);
  return step;
};

let staging: string;
beforeEach(() => {
  staging = mkdtempSync(path.join(tmpdir(), "foa-art-"));
});
afterEach(() => rmSync(staging, { recursive: true, force: true }));

const PNG = "iVBORw0KGgo=";
const response = { timestamp: new Date(0), modelId: "mock", headers: {} };

/** Models that answer with a picture or a video and the gateway's facts, and keep what they were asked. */
function fakes(gateway: Record<string, string> = {}) {
  let n = 0;
  const facts = () => ({
    gateway: { generationId: `gen_${++n}`, ...gateway },
  });
  const pictures: Parameters<MockImageModelV4["doGenerate"]>[0][] = [];
  const films: Parameters<NonNullable<MockVideoModelV4["doGenerate"]>>[0][] =
    [];
  const image = new MockImageModelV4({
    doGenerate: async (options) => {
      pictures.push(options);
      return {
        images: [PNG],
        warnings: [],
        response,
        providerMetadata: facts() as never,
      };
    },
  });
  const video = new MockVideoModelV4({
    doGenerate: async (options) => {
      films.push(options);
      return {
        videos: [{ type: "base64", data: "AAAA", mediaType: "video/mp4" }],
        warnings: [],
        response,
        providerMetadata: facts(),
      };
    },
  });
  const deps: Deps = {
    staging,
    models: { image, video },
    siteDrawing: async (id) => Buffer.from(`drawing of ${id}`),
    now: () => new Date("2027-01-04T10:00:00Z"),
  };
  return { pictures, films, deps };
}

const request = (id: string, step: string, over: Partial<Request> = {}) => {
  const piece = pieceOf(id);
  return {
    piece,
    step: stepOf(piece, step),
    quality: "high" as const,
    cap: 20,
    ...over,
  };
};

describe("pieces.md", () => {
  it("has a prompt for every drawing the site keeps a place for", () => {
    expect(pieces.map((p) => p.id)).toEqual([...PLANNED_ART_IDS]);
  });

  it("starts every step from something that exists by then", () => {
    for (const { id, steps } of pieces) {
      for (const [i, step] of steps.entries()) {
        const before = steps.slice(0, i).map((s) => s.name);
        const from =
          step.make === "image"
            ? step.references
            : [step.first, step.last ?? step.first];
        expect(from.length, id).toBeGreaterThan(0);
        for (const ref of from) {
          if (ref.startsWith("site:"))
            expect(SITE_ART_IDS, id).toContain(ref.slice(5));
          else expect(before, `${id} ${step.name}`).toContain(ref);
        }
      }
    }
  });

  it("asks for a background the build can clear, in a folder it knows", () => {
    for (const { id, steps, build } of pieces) {
      expect(ART_FOLDERS as readonly string[]).toContain(build.folder);
      for (const step of steps) {
        const wanted =
          step.make === "image" && step.background === "transparent"
            ? /fully transparent/
            : /flat pure green/;
        expect(step.prompt, `${id} ${step.name}`).toMatch(wanted);
        expect(step.prompt, `${id} ${step.name}`).toMatch(
          /no people|people or hands/i
        );
      }
    }
  });
});

describe("make", () => {
  it("sends the prompt with the site's own drawing, once, and keeps the result in staging", async () => {
    const { pictures, deps } = fakes({ cost: "0.061" });
    const req = request("living-cat-lick", "lick");
    const call = await make(req, deps);

    expect(pictures).toHaveLength(1);
    const sent = pictures[0];
    expect(sent?.prompt).toBe(req.step.prompt);
    expect(sent?.n).toBe(1);
    expect(sent?.files).toHaveLength(1);
    expect(sent?.providerOptions.openai).toMatchObject({
      quality: "high",
      background: "opaque",
    });
    expect(call).toMatchObject({
      model: "openai/gpt-image-2.5-sunburst",
      file: "living-cat-lick/lick-1.png",
      cost: 0.061,
      generationId: "gen_1",
      made: true,
    });
    expect(
      readdirSync(staging, { recursive: true, encoding: "utf8" }).sort()
    ).toEqual(["living-cat-lick", "living-cat-lick/lick-1.png", "spend.json"]);
  });

  it("films from the first picture to the last one, silent and without retries", async () => {
    const { films, deps } = fakes({ cost: "0.3" });
    await make(request("living-cat-lick", "lick"), deps);
    const call = await make(request("living-cat-lick", "motion"), deps);
    expect(films).toHaveLength(1);
    expect(films[0]).toMatchObject({
      duration: 4,
      resolution: "960x960",
      generateAudio: false,
      frameImages: [{ frameType: "first_frame" }, { frameType: "last_frame" }],
    });
    expect(call.file).toBe("living-cat-lick/motion-1.mp4");
  });

  it("can send an address in place of a file", async () => {
    const { films, deps } = fakes();
    const url = "https://pictures.example/cat.png";
    await make(
      request("living-cat-lick", "motion", {
        urls: { "site:living-cat": url, lick: url },
      }),
      deps
    );
    expect(films[0]?.frameImages?.[0]?.image).toMatchObject({
      type: "url",
      url,
    });
  });

  it("asks for the step before it, and calls nothing", async () => {
    const { films, deps } = fakes();
    await expect(
      make(request("living-cat-lick", "motion"), deps)
    ).rejects.toThrow('make "lick" for living-cat-lick first');
    expect(films).toHaveLength(0);
    expect(readCalls(staging)).toEqual([]);
  });

  it.each([0, -1, Number.NaN, 20.01, Number.POSITIVE_INFINITY])(
    "refuses a cap of %s",
    async (cap) => {
      const { pictures, deps } = fakes();
      await expect(
        make(request("peek-cow", "drawing", { cap }), deps)
      ).rejects.toThrow("the cap must be above $0 and at most $20");
      expect(pictures).toHaveLength(0);
    }
  );

  it("stops before the call that could pass the cap", async () => {
    const { pictures, deps } = fakes({ cost: "0.14" });
    const req = request("peek-cow", "drawing", { cap: 0.3 });
    expect(mostItCosts(req.step, "high")).toBe(0.14);
    await make(req, deps);
    await make(req, deps);
    await expect(make(req, deps)).rejects.toThrow(
      "$0.28 is spent or set aside, and this could cost $0.14, past the cap of $0.30"
    );
    expect(pictures).toHaveLength(2);
    expect(existsSync(path.join(staging, "peek-cow/drawing-3.png"))).toBe(
      false
    );
  });

  it("counts a failed call in full, because it may have been charged", async () => {
    const { deps } = fakes();
    let asideDuringCall = -1;
    deps.models.image = new MockImageModelV4({
      doGenerate: async () => {
        asideDuringCall = spent(readCalls(staging));
        throw new Error("the gateway hung up");
      },
    });
    const req = request("peek-cow", "drawing");
    await expect(make(req, deps)).rejects.toThrow("the gateway hung up");
    expect(asideDuringCall).toBe(0.14);
    expect(readCalls(staging)).toMatchObject([
      { made: false, cost: null, reserved: 0.14 },
    ]);
    // The next try works, and doesn't take the failed one's number.
    const { deps: working } = fakes({ cost: "0.05" });
    const call = await make(req, working);
    expect(call.file).toBe("peek-cow/drawing-2.png");
    expect(spent(readCalls(staging))).toBeCloseTo(0.19);
  });

  it.each<Record<string, string>>([{}, { cost: "0" }, { cost: "unknown" }])(
    "keeps the amount set aside when the gateway's cost is %j",
    async (facts) => {
      const { deps } = fakes(facts);
      const call = await make(request("peek-cow", "drawing"), deps);
      expect(call.cost).toBeNull();
      expect(spent(readCalls(staging))).toBe(0.14);
    }
  );

  it("won't spend while another run does, or on a record it can't read", async () => {
    const { pictures, deps } = fakes();
    const lock = path.join(staging, "spend.lock");
    writeFileSync(lock, "");
    await expect(make(request("peek-cow", "drawing"), deps)).rejects.toThrow(
      "another run is going"
    );
    expect(existsSync(lock)).toBe(true);
    rmSync(lock);
    writeFileSync(path.join(staging, "spend.json"), '[{"cost": "none"}]');
    await expect(make(request("peek-cow", "drawing"), deps)).rejects.toThrow();
    expect(pictures).toHaveLength(0);
    expect(existsSync(lock)).toBe(false);
  });

  it("never writes over a file put there by hand", async () => {
    const { deps } = fakes();
    mkdirSync(path.join(staging, "peek-cow"));
    writeFileSync(path.join(staging, "peek-cow/drawing-4.png"), "by hand");
    const call = await make(request("peek-cow", "drawing"), deps);
    expect(call.file).toBe("peek-cow/drawing-5.png");
  });
});

describe("manifestEntry", () => {
  const verdict = { judges: 3, mean: 4.5 };
  /** What build.ts adds; an id the registry knows, as after a build. */
  const registered = (
    entry: ReturnType<typeof manifestEntry>,
    size: { width: number; height: number; frames: number | null }
  ) => ({
    id: "living-cat",
    file: "living/living-cat.webp",
    kind: entry.kind,
    ...entry.meta,
    ...size,
    ...("repeatFrom" in entry && { repeatFrom: entry.repeatFrom }),
    bytes: 1,
    sha256: "0".repeat(64),
  });

  it("records the tries that were chosen, in the form art.json takes", async () => {
    const { deps } = fakes({ cost: "0.1" });
    await make(request("living-cat-lick", "lick"), deps);
    await make(request("living-cat-lick", "lick"), deps);
    await make(
      request("living-cat-lick", "motion", { use: { lick: 1 } }),
      deps
    );
    const piece = pieceOf("living-cat-lick");
    const entry = manifestEntry(piece, staging, verdict, { lick: 1 }, [0, 9]);

    expect(entry).toMatchObject({
      id: "living-cat-lick",
      over: "living-cat",
      repeatFrom: 4,
      source: {
        type: "video",
        path: "living-cat-lick/motion-1.mp4",
        frames: 10,
        pick: [0, 9],
      },
      meta: {
        tool: "AI Gateway",
        model: "openai/gpt-image-2.5-sunburst",
        video: "bytedance/seedance-2.0-mini",
        flowId: null,
        generationIds: ["gen_1", "gen_3"],
        generatedAt: "2027-01-04",
        review: { judges: 3, mean: 4.5, humanReviewer: null },
      },
    });
    expect(entry.meta.prompt).toMatch(/^Lick: Edit of .* Motion: Locked-off/);
    const row = registered(entry, { width: 193, height: 228, frames: 10 });
    expect(artSchema.safeParse(row).error).toBeUndefined();
  });

  it("lists a pose strip's drawings in order", async () => {
    const { deps } = fakes();
    const piece = pieceOf("living-myna-poses");
    for (const step of piece.steps)
      await make({ piece, step, quality: "low", cap: 5 }, deps);
    const entry = manifestEntry(piece, staging, verdict);
    expect(entry.source).toEqual({
      type: "poses",
      paths: piece.steps.map((s) => `living-myna-poses/${s.name}-1.png`),
    });
    expect(entry.meta.video).toBeNull();
  });

  it("refuses a piece below the rubric's bar, or that nobody can trace", async () => {
    const { deps } = fakes();
    const piece = pieceOf("peek-cow");
    await make(request("peek-cow", "drawing"), deps);
    for (const low of [
      { judges: 2, mean: 4.5 },
      { judges: 3, mean: 3.9 },
    ])
      expect(() => manifestEntry(piece, staging, low)).toThrow(
        "three judges or more"
      );
    writeFileSync(path.join(staging, "peek-cow/drawing-2.png"), "by hand");
    expect(() => manifestEntry(piece, staging, verdict)).toThrow(
      "drawing-2.png is not in the spending record"
    );
    expect(() =>
      manifestEntry(piece, staging, verdict, { drawing: 1 })
    ).not.toThrow();
  });
});

describe("generate.ts", () => {
  const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        path.join(import.meta.dirname, "generate.ts"),
        ...args,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, ART_STAGING: staging, AI_GATEWAY_API_KEY: "" },
      }
    );
    return { status, out: stdout + stderr };
  };

  it("only shows the prompt and the price without --spend, whatever the cap", () => {
    const { status, out } = run("peek-cow", "drawing", "--cap", "20");
    expect(status).toBe(0);
    expect(out).toContain("The cream zebu cow from the input image");
    expect(out).toContain("Costs at most: $0.14");
    expect(out).toContain("Nothing was called");
    expect(readdirSync(staging)).toEqual([]);
  });

  it("won't spend without a cap", () => {
    const { status, out } = run("peek-cow", "drawing", "--spend");
    expect(status).not.toBe(0);
    expect(out).toContain("--spend needs --cap <dollars>");
    expect(readdirSync(staging)).toEqual([]);
  });
});
