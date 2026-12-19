import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_DOCUMENT_RULE,
  DEFAULT_IMAGE_RULE,
} from "@/server/modules/entries/domain/upload-rules";
import { confirmedAdult, PDF } from "@/server/modules/entries/testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import type { EntryUploadSteps } from "../_lib/upload-flow";
import { EntryUpload } from "./entry-upload";
import {
  EntryUploadForm,
  sendEntrySubmission,
  type DisciplineOption,
  type EntrySubmitDeps,
  type FormError,
  type UploadLabels,
} from "./entry-upload-form";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const emptyErrors = new Proxy({} as Record<FormError, string>, {
  get: (_target, prop) => String(prop),
});

const labels: UploadLabels = {
  form: {
    details: "Entry details",
    discipline: "Discipline",
    chooseDiscipline: "Choose a discipline",
    title: "Title",
    titleRequired: "Enter a title.",
    description: "Short description",
    descriptionRequired: "Enter a short description.",
    statement: "Statement (optional)",
    previewAlt: "Preview",
    problem: "Problem",
    measuring: "Measuring…",
  },
  kinds: {
    image: {
      file: "Choose an image",
      submit: "Submit entry",
      replace: "Replace image",
      ["retry"]: "Retry image",
      busy: "Uploading image…",
    },
    video: {
      file: "Choose a video",
      submit: "Submit entry",
      replace: "Replace video",
      ["retry"]: "Retry video",
      busy: "Uploading video…",
    },
    document: {
      file: "Choose a PDF",
      submit: "Submit entry",
      replace: "Replace PDF",
      ["retry"]: "Retry PDF",
      busy: "Uploading essay…",
    },
  },
  essay: {
    method: "How will you send your essay?",
    typed: "Type it here",
    document: "Upload a PDF",
    text: "Your essay",
    textHint: "Up to 1,500 words.",
    textRequired: "Type your essay.",
    count: "{count} of 1,500 words",
    submit: "Submit entry",
    replace: "Save new essay",
    ["retry"]: "Submit typed essay",
    busy: "Saving essay…",
  },
  errors: {
    image: emptyErrors,
    video: emptyErrors,
    document: emptyErrors,
  },
};

const essayOption: DisciplineOption = {
  value: "essay",
  label: "Essay",
  format: "essay",
  rule: DEFAULT_DOCUMENT_RULE,
  hint: "PDF. Up to 10 MB.",
};

const drawingOption: DisciplineOption = {
  value: "drawing",
  label: "Drawing",
  format: "image",
  rule: DEFAULT_IMAGE_RULE,
  hint: "JPEG or PNG. Up to 20 MB.",
};

function hasStatementTextarea(html: string): boolean {
  const match = html.match(/<textarea\b[^>]*name="statement"[^>]*>/);
  return Boolean(match && match[0].includes('id="entry-statement"'));
}

describe("<EntryUploadForm> essay statement field", () => {
  it("renders the optional statement input for typed essays", () => {
    const html = renderToStaticMarkup(
      <EntryUploadForm
        registrationId="0190f5a2-0000-7000-8000-000000000001"
        options={[essayOption]}
        mode="submit"
        allowEssayDocument={false}
        labels={labels}
      />
    );

    expect(hasStatementTextarea(html)).toBe(true);
    expect(html).toContain("Statement (optional)");
  });

  it("prefills the existing statement when replacing an essay", () => {
    const html = renderToStaticMarkup(
      <EntryUploadForm
        registrationId="0190f5a2-0000-7000-8000-000000000001"
        options={[essayOption]}
        mode="replace"
        text={{
          title: "Street dogs",
          description: "A short description.",
          statement: "Written after feeding our lane's puppies.",
        }}
        essay="Every summer we leave bowls of water."
        allowEssayDocument={true}
        labels={labels}
      />
    );

    expect(hasStatementTextarea(html)).toBe(true);
    expect(html).toContain("Written after feeding our lane&#x27;s puppies.");
  });

  it("keeps showing the statement input for non-essay entries", () => {
    const html = renderToStaticMarkup(
      <EntryUploadForm
        registrationId="0190f5a2-0000-7000-8000-000000000001"
        options={[drawingOption]}
        mode="submit"
        allowEssayDocument={false}
        labels={labels}
      />
    );

    expect(hasStatementTextarea(html)).toBe(true);
  });
});

describe("<EntryUpload> artwork resolution hint", () => {
  it("shows the minimum pixel requirement in the file hint only when enabled", async () => {
    const h = await createHarness();
    const disabledHtml = await renderHtml(
      <EntryUpload
        registrationId="0190f5a2-0000-7000-8000-000000000001"
        options={[{ value: "drawing", rule: DEFAULT_IMAGE_RULE }]}
        mode="submit"
        minArtworkShortEdgePx={0}
        capabilities={h.deps}
      />
    );
    expect(visibleText(disabledHtml)).not.toContain(
      "pixels on the shorter side"
    );

    const enabledHtml = await renderHtml(
      <EntryUpload
        registrationId="0190f5a2-0000-7000-8000-000000000001"
        options={[{ value: "drawing", rule: DEFAULT_IMAGE_RULE }]}
        mode="retry"
        minArtworkShortEdgePx={600}
        capabilities={h.deps}
      />
    );
    const enabledText = visibleText(enabledHtml);
    expect(enabledText).toContain("At least 600 pixels on the shorter side.");
    expect(enabledText).toContain("Upload another image");
  });
});

describe("sendEntrySubmission for essays", () => {
  it("submits the optional statement for a typed essay instead of forcing an empty string", async () => {
    const h = await createHarness();
    const asha = await confirmedAdult(h, { disciplines: ["essay"] });
    const data = new FormData();
    data.set("title", "Water bowls on our lane");
    data.set("description", "How neighbours look after street dogs.");
    data.set("statement", "  Inspired by Bruno, who sleeps near our gate.  ");
    const submitEssay = vi.fn<EntrySubmitDeps["submitEssay"]>((input) =>
      h.as(asha.actor).submitEssayText(input)
    );
    const unusedUpload: EntryUploadSteps = {
      start: vi.fn(),
      complete: vi.fn(),
      put: vi.fn(),
    };

    const outcome = await sendEntrySubmission(
      {
        registrationId: asha.registrationId,
        discipline: "essay",
        typing: true,
        data,
        essayText: "Every morning we refill the bowls near the shade tree.",
        rule: DEFAULT_DOCUMENT_RULE,
        durationMs: null,
        upload: { attempt: null },
      },
      { submitEssay, upload: unusedUpload }
    );

    expect(outcome).toMatchObject({ ok: true });
    expect(submitEssay).toHaveBeenCalledWith(
      expect.objectContaining({
        discipline: "essay",
        statement: "Inspired by Bruno, who sleeps near our gate.",
      })
    );
    if (!outcome.ok) return;
    const saved = await h.as(asha.actor).getEntry({ code: outcome.entryCode });
    expect(saved).toMatchObject({
      ok: true,
      entry: {
        discipline: "essay",
        statement: "Inspired by Bruno, who sleeps near our gate.",
      },
    });
  });

  it("submits the optional statement when uploading an essay PDF", async () => {
    const data = new FormData();
    data.set("title", "Water bowls on our lane");
    data.set("description", "A short essay about street dogs.");
    data.set("statement", "  Written by hand and scanned as a PDF.  ");
    const start = vi.fn<EntryUploadSteps["start"]>(async () => ({
      ok: true,
      fileId: "0190f5a2-0000-7000-8000-000000000010",
      uploadUrl: "https://storage.example.test/upload",
      headers: { "content-type": "application/pdf" },
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    }));
    const put = vi.fn<EntryUploadSteps["put"]>(async () => true);
    const complete = vi.fn<EntryUploadSteps["complete"]>(async () => ({
      ok: true,
      entryCode: "PAWS27-E-ABC123",
      status: "processing",
    }));

    const outcome = await sendEntrySubmission(
      {
        registrationId: "0190f5a2-0000-7000-8000-000000000001",
        discipline: "essay",
        typing: false,
        data,
        essayText: "",
        file: new File([new Uint8Array(PDF)], "essay.pdf", {
          type: "application/pdf",
        }),
        rule: DEFAULT_DOCUMENT_RULE,
        durationMs: null,
        upload: { attempt: null },
      },
      { submitEssay: vi.fn(), upload: { start, put, complete } }
    );

    expect(outcome).toEqual({ ok: true, entryCode: "PAWS27-E-ABC123" });
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({
        discipline: "essay",
        statement: "Written by hand and scanned as a PDF.",
      })
    );
  });

  it("returns opensAt when submitting a typed essay before submissions_open", async () => {
    const opensAt = new Date("2027-02-01T04:30:00.000Z");
    const data = new FormData();
    data.set("title", "Water bowls on our lane");
    data.set("description", "A short essay about street dogs.");
    const submitEssay = vi.fn<EntrySubmitDeps["submitEssay"]>(async () => ({
      ok: false,
      error: "submission_not_open",
      opensAt,
    }));

    const outcome = await sendEntrySubmission(
      {
        registrationId: "0190f5a2-0000-7000-8000-000000000001",
        discipline: "essay",
        typing: true,
        data,
        essayText: "Kindness starts on our street.",
        rule: DEFAULT_DOCUMENT_RULE,
        durationMs: null,
        upload: { attempt: null },
      },
      {
        submitEssay,
        upload: { start: vi.fn(), put: vi.fn(), complete: vi.fn() },
      }
    );

    expect(outcome).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt,
    });
  });
});
