import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_DOCUMENT_RULE,
  DEFAULT_IMAGE_RULE,
  DEFAULT_VIDEO_RULE,
} from "@/server/modules/entries/domain/upload-rules";
import { CLIP, essayOf, PHOTO } from "@/server/modules/entries/testing";
import type { SchoolRoundView } from "@/server/modules/school-round";
import { SHORTLIST_ONLY_DECLARATIONS } from "@/server/modules/school-round/domain/shortlist-only";
import { unconfiguredScanner } from "@/server/ports/malware-scanner";
import { unconfiguredStorage } from "@/server/ports/storage";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { ShortlistOnlyStudents } from "./shortlist-only-students";
import {
  submitShortlistedEntry,
  type ShortlistedChoice,
  type ShortlistedSubmitDeps,
} from "./shortlisted-entry-form";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const IDS = {
  institutionId: "0190f5a2-0000-7000-8000-000000000099",
  reference: "PAWS27-I-001",
  registrationId: "0190f5a2-0000-7000-8000-000000000002",
};

const videoChoice: ShortlistedChoice = {
  value: "videography",
  label: "Videography",
  rule: DEFAULT_VIDEO_RULE,
  hint: "Accepted: MP4, MOV, 3GP or WebM. Up to 200 MB and 3 minutes.",
};

const imageChoice: ShortlistedChoice = {
  value: "drawing",
  label: "Drawing",
  rule: DEFAULT_IMAGE_RULE,
  hint: "Accepted: JPEG, PNG, WebP, HEIC or HEIF. Up to 20 MB.",
};

const essayChoice: ShortlistedChoice = {
  value: "essay",
  label: "Essay",
  format: "essay",
  rule: DEFAULT_DOCUMENT_RULE,
  hint: "Accepted: PDF. Up to 10 MB.",
};

function makeEssayFormData(
  essay: string,
  extra: { statement?: string; position?: string } = {}
): FormData {
  const data = new FormData();
  data.set("title", "Water bowls on our street");
  data.set("description", "How neighbours look after street dogs.");
  data.set("statement", extra.statement ?? "");
  data.set("essay", essay);
  if (extra.position !== undefined) data.set("position", extra.position);
  for (const key of SHORTLIST_ONLY_DECLARATIONS) {
    data.append("declarations", key);
  }
  return data;
}

function makeFormData(file: File): FormData {
  const data = new FormData();
  data.set("title", "Street dog clip");
  data.set("description", "A short clip from our neighbourhood.");
  data.set("statement", "");
  data.set("file", file);
  for (const key of SHORTLIST_ONLY_DECLARATIONS) {
    data.append("declarations", key);
  }
  return data;
}

type MockShortlistedSubmitDeps = {
  [K in keyof ShortlistedSubmitDeps]: ReturnType<
    typeof vi.fn<ShortlistedSubmitDeps[K]>
  >;
};

function makeDeps(
  overrides: Partial<MockShortlistedSubmitDeps> = {}
): MockShortlistedSubmitDeps {
  return {
    start: vi.fn<ShortlistedSubmitDeps["start"]>(async () => ({
      ok: true,
      fileId: "0190f5a2-0000-7000-8000-000000000010",
      uploadUrl: "https://storage.example.test/upload",
      headers: { "content-type": "video/quicktime" },
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    })),
    complete: vi.fn<ShortlistedSubmitDeps["complete"]>(async () => ({
      ok: true,
      entryCode: "PAWS27-E-ABC123",
      status: "school_shortlisted",
    })),
    submitEssay: vi.fn<ShortlistedSubmitDeps["submitEssay"]>(async () => ({
      ok: true,
      entryCode: "PAWS27-E-ESSAY1",
      status: "school_shortlisted",
    })),
    put: vi.fn<ShortlistedSubmitDeps["put"]>(async () => {}),
    readVideoLength: vi.fn<ShortlistedSubmitDeps["readVideoLength"]>(
      async () => 45_000
    ),
    ...overrides,
  };
}

function makeRound(
  disciplines: SchoolRoundView["students"][number]["disciplines"],
  entry: SchoolRoundView["students"][number]["entry"] = null
): SchoolRoundView {
  return {
    id: "0190f5a2-0000-7000-8000-000000000003",
    reference: IDS.reference,
    institutionName: "Test School",
    competition: {
      id: "0190f5a2-0000-7000-8000-000000000001",
      code: "PAWS27",
      name: "Paws on the Pavement",
      status: "school_judging",
      digitalScope: "shortlist_only",
    },
    status: "open",
    canEdit: true,
    finalised: null,
    closed: null,
    limits: { shortlistSize: 5, positions: 3 },
    panel: [],
    conductCertified: false,
    categories: [],
    entryCount: entry ? 1 : 0,
    blockers: [],
    students: [
      {
        registrationId: IDS.registrationId,
        name: "Student A Rao",
        registrationNumber: "PAWS27-R-0001",
        ageGroupLabel: "Group A",
        disciplines,
        entry,
      },
    ],
  };
}

describe("submitShortlistedEntry video duration validation", () => {
  it("rejects an over-length video in the client check before starting the upload", async () => {
    const video = new File([new Uint8Array(CLIP)], "long.mov", {
      type: "video/quicktime",
    });
    const deps = makeDeps({
      readVideoLength: vi.fn(async () => 181_001),
    });

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "videography",
        choice: videoChoice,
        canEdit: true,
        currentPosition: null,
        data: makeFormData(video),
      },
      deps
    );

    expect(outcome).toEqual({ ok: false, error: "too_long" });
    expect(deps.readVideoLength).toHaveBeenCalledWith(video);
    expect(deps.start).not.toHaveBeenCalled();
    expect(deps.put).not.toHaveBeenCalled();
    expect(deps.complete).not.toHaveBeenCalled();
  });

  it("forwards durationMs to startShortlistedEntryAction for a valid-length video", async () => {
    const video = new File([new Uint8Array(CLIP)], "clip.mov", {
      type: "video/quicktime",
    });
    const deps = makeDeps({
      readVideoLength: vi.fn(async () => 45_000),
    });

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "videography",
        choice: videoChoice,
        canEdit: true,
        currentPosition: null,
        data: makeFormData(video),
      },
      deps
    );

    expect(outcome).toEqual({ ok: true });
    expect(deps.start).toHaveBeenCalledWith(
      expect.objectContaining({
        ...IDS,
        discipline: "videography",
        file: {
          name: "clip.mov",
          type: "video/quicktime",
          size: CLIP.length,
          durationMs: 45_000,
        },
      })
    );
    expect(deps.put).toHaveBeenCalledOnce();
    expect(deps.complete).toHaveBeenCalledOnce();
  });

  it("lets a video whose length the browser couldn't decode proceed with durationMs: null", async () => {
    const video = new File([new Uint8Array(CLIP)], "hevc.mov", {
      type: "video/quicktime",
    });
    const deps = makeDeps({
      readVideoLength: vi.fn(async () => null),
    });

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "videography",
        choice: videoChoice,
        canEdit: true,
        currentPosition: null,
        data: makeFormData(video),
      },
      deps
    );

    expect(outcome).toEqual({ ok: true });
    expect(deps.start).toHaveBeenCalledWith(
      expect.objectContaining({
        file: expect.objectContaining({ durationMs: null }),
      })
    );
  });

  it("reuses an already-started measuredLength promise without reading the video twice", async () => {
    const video = new File([new Uint8Array(CLIP)], "clip.mov", {
      type: "video/quicktime",
    });
    const deps = makeDeps();

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "videography",
        choice: videoChoice,
        canEdit: true,
        currentPosition: null,
        data: makeFormData(video),
        measuredLength: Promise.resolve(90_000),
      },
      deps
    );

    expect(outcome).toEqual({ ok: true });
    expect(deps.readVideoLength).not.toHaveBeenCalled();
    expect(deps.start).toHaveBeenCalledWith(
      expect.objectContaining({
        file: expect.objectContaining({ durationMs: 90_000 }),
      })
    );
  });

  it("does not measure video length or pass durationMs for image entries", async () => {
    const image = new File([new Uint8Array(PHOTO)], "drawing.jpg", {
      type: "image/jpeg",
    });
    const deps = makeDeps();

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "drawing",
        choice: imageChoice,
        canEdit: true,
        currentPosition: null,
        data: makeFormData(image),
      },
      deps
    );

    expect(outcome).toEqual({ ok: true });
    expect(deps.readVideoLength).not.toHaveBeenCalled();
    const startArg = deps.start.mock.calls[0]![0];
    expect("durationMs" in startArg.file).toBe(false);
  });
});

describe("<ShortlistOnlyStudents> video duration hint", () => {
  it("shows the video length limit in the file hint for videography and keeps image hints unchanged", async () => {
    const h = await createHarness();
    const videoHtml = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["videography"])}
        institutionId={IDS.institutionId}
        capabilities={h.deps}
      />
    );
    expect(visibleText(videoHtml)).toContain("Up to 200 MB and 3 minutes.");

    const imageHtml = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["drawing"])}
        institutionId={IDS.institutionId}
        capabilities={h.deps}
      />
    );
    const imageText = visibleText(imageHtml);
    expect(imageText).toContain("Up to 20 MB.");
    expect(imageText).not.toContain("minutes");
  });

  it("shows the minimum artwork resolution hint and surfaces resolution_too_low failures with retry upload", async () => {
    const h = await createHarness();
    await h.settings.set("entries.minArtworkShortEdgePx", 600);

    const html = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["drawing"], {
          entryId: "0190f5a2-0000-7000-8000-000000000077",
          code: "PAWS27-E-LOWRES",
          title: "Small scan",
          description: "A low-resolution upload.",
          statement: null,
          discipline: "drawing",
          status: "school_shortlisted",
          upload: "failed",
          latestProblem: "resolution_too_low",
          hasLiveFile: false,
          position: 1,
        })}
        institutionId={IDS.institutionId}
        capabilities={h.deps}
      />
    );
    const text = visibleText(html);
    expect(text).toContain("At least 600 pixels on the shorter side.");
    expect(text).toContain("The image resolution is too low.");
    expect(text).toContain("600 pixels");
    expect(text).toContain("Upload work again for Student A Rao");
  });
});

describe("submitShortlistedEntry typed essays", () => {
  it("submits a typed essay via submitEssay without calling upload steps", async () => {
    const deps = makeDeps();

    const outcome = await submitShortlistedEntry(
      {
        ...IDS,
        discipline: "essay",
        choice: essayChoice,
        typing: true,
        canEdit: true,
        currentPosition: null,
        data: makeEssayFormData(
          "Every summer we fill fresh bowls of water for dogs on our lane.",
          { statement: "Written for kindness week.", position: "2" }
        ),
      },
      deps
    );

    expect(outcome).toEqual({ ok: true });
    expect(deps.submitEssay).toHaveBeenCalledWith({
      ...IDS,
      discipline: "essay",
      title: "Water bowls on our street",
      description: "How neighbours look after street dogs.",
      statement: "Written for kindness week.",
      essay: "Every summer we fill fresh bowls of water for dogs on our lane.",
      position: 2,
      declarations: [...SHORTLIST_ONLY_DECLARATIONS],
    });
    expect(deps.start).not.toHaveBeenCalled();
    expect(deps.put).not.toHaveBeenCalled();
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.readVideoLength).not.toHaveBeenCalled();
  });

  it("validates empty and over-word-limit typed essays before calling the server action", async () => {
    const deps = makeDeps();

    expect(
      await submitShortlistedEntry(
        {
          ...IDS,
          discipline: "essay",
          choice: essayChoice,
          typing: true,
          canEdit: true,
          currentPosition: null,
          data: makeEssayFormData("   \n\t  "),
        },
        deps
      )
    ).toEqual({ ok: false, error: "empty" });

    expect(
      await submitShortlistedEntry(
        {
          ...IDS,
          discipline: "essay",
          choice: essayChoice,
          typing: true,
          canEdit: true,
          currentPosition: null,
          data: makeEssayFormData(essayOf(1501)),
        },
        deps
      )
    ).toEqual({ ok: false, error: "too_many_words" });

    expect(deps.submitEssay).not.toHaveBeenCalled();
  });

  it("maps shortlist_invalid problems from submitEssay to the specific problem code", async () => {
    const deps = makeDeps({
      submitEssay: vi.fn(async () => ({
        ok: false as const,
        error: "shortlist_invalid" as const,
        problems: [
          { code: "position_taken" as const, entryId: "e1", position: 1 },
        ],
      })),
    });

    expect(
      await submitShortlistedEntry(
        {
          ...IDS,
          discipline: "essay",
          choice: essayChoice,
          typing: true,
          canEdit: true,
          currentPosition: null,
          data: makeEssayFormData("A short essay.", { position: "1" }),
        },
        deps
      )
    ).toEqual({ ok: false, error: "position_taken" });
  });
});

describe("<ShortlistOnlyStudents> typed essays", () => {
  it("renders a typed essay form in production when essay_pdf capability is off", async () => {
    const h = await createHarness();
    const productionCaps = {
      ...h.deps,
      appEnv: "production" as const,
      storage: unconfiguredStorage,
      scanner: unconfiguredScanner,
    };

    const html = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["essay"])}
        institutionId={IDS.institutionId}
        capabilities={productionCaps}
      />
    );

    expect(html).toMatch(/<textarea\b[^>]*name="essay"/);
    expect(html).not.toMatch(/type="file"/);
    expect(html).not.toMatch(/type="radio"/);
    const text = visibleText(html);
    expect(text).toContain("Create shortlisted entry for Student A Rao");
    expect(text).toContain("0 of 1,500 words");
    expect(text).not.toContain("Upload a PDF");
  });

  it("prefills an existing typed essay and shows its word count when essay_pdf is off", async () => {
    const h = await createHarness();
    const productionCaps = {
      ...h.deps,
      appEnv: "production" as const,
      storage: unconfiguredStorage,
      scanner: unconfiguredScanner,
    };

    const html = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["essay"], {
          entryId: "0190f5a2-0000-7000-8000-000000000055",
          code: "PAWS27-E-ESSAY1",
          title: "Water bowls on our street",
          description: "How neighbours care for community dogs.",
          statement: "Written during kindness week.",
          discipline: "essay",
          status: "school_shortlisted",
          upload: "live",
          hasLiveFile: true,
          position: 1,
          essay: {
            body: {
              paragraphs: [
                ["Every morning we refill the bowls."],
                ["Our street dogs know the shade tree."],
              ],
            },
            wordCount: 13,
          },
        })}
        institutionId={IDS.institutionId}
        capabilities={productionCaps}
      />
    );

    expect(html).toMatch(/<textarea\b[^>]*name="essay"/);
    expect(html).toContain("Every morning we refill the bowls.");
    expect(html).toContain("Our street dogs know the shade tree.");
    const text = visibleText(html);
    expect(text).toContain("Typed essay saved (13 words).");
    expect(text).toContain("13 of 1,500 words");
  });

  it("offers PDF upload alongside typed essay when essay_pdf capability is enabled", async () => {
    const h = await createHarness();

    const html = await renderHtml(
      <ShortlistOnlyStudents
        round={makeRound(["essay"])}
        institutionId={IDS.institutionId}
        capabilities={h.deps}
      />
    );

    expect(html).toMatch(/type="radio"[^>]*value="typed"/);
    expect(html).toMatch(/type="radio"[^>]*value="document"/);
    expect(html).toMatch(/<textarea\b[^>]*name="essay"/);
    const text = visibleText(html);
    expect(text).toContain("Type it here");
    expect(text).toContain("Upload a PDF");
  });
});
