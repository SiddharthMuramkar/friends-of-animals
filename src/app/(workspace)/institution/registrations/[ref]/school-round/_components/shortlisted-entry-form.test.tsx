import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_IMAGE_RULE,
  DEFAULT_VIDEO_RULE,
} from "@/server/modules/entries/domain/upload-rules";
import { CLIP, PHOTO } from "@/server/modules/entries/testing";
import type { SchoolRoundView } from "@/server/modules/school-round";
import { SHORTLIST_ONLY_DECLARATIONS } from "@/server/modules/school-round/domain/shortlist-only";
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

function makeDeps(
  overrides: Partial<ShortlistedSubmitDeps> = {}
): ShortlistedSubmitDeps & {
  start: ReturnType<typeof vi.fn<ShortlistedSubmitDeps["start"]>>;
  complete: ReturnType<typeof vi.fn<ShortlistedSubmitDeps["complete"]>>;
  put: ReturnType<typeof vi.fn<ShortlistedSubmitDeps["put"]>>;
  readVideoLength: ReturnType<
    typeof vi.fn<ShortlistedSubmitDeps["readVideoLength"]>
  >;
} {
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
    put: vi.fn<ShortlistedSubmitDeps["put"]>(async () => {}),
    readVideoLength: vi.fn<ShortlistedSubmitDeps["readVideoLength"]>(
      async () => 45_000
    ),
    ...overrides,
  };
}

function makeRound(
  disciplines: SchoolRoundView["students"][number]["disciplines"]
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
    limits: { shortlist: 5, positions: 3 },
    panel: [],
    conductCertified: false,
    categories: [],
    entryCount: 0,
    blockers: [],
    students: [
      {
        registrationId: IDS.registrationId,
        name: "Student A Rao",
        registrationNumber: "PAWS27-R-0001",
        ageGroupLabel: "Group A",
        disciplines,
        entry: null,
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
});
