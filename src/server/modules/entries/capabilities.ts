import type { UseCaseContext } from "../../use-cases";
import { unconfiguredScanner } from "../../ports/malware-scanner";
import { unconfiguredStorage } from "../../ports/storage";
import { canProcess, canUpload } from "../files/domain/capabilities";
import {
  isEntryFilePurpose,
  isFilePurposeAvailable,
  type EntryFilePurpose,
} from "../files/domain/purposes";
import type { UploadKind } from "./domain/upload-rules";
import { uploadRuleFor } from "./rules";

type EntryCapabilities = Pick<
  UseCaseContext,
  "appEnv" | "files" | "storage" | "scanner"
>;

export const ENTRY_UPLOAD_PURPOSES = {
  image: "entry_image",
  video: "entry_video",
  document: "entry_document",
} as const satisfies Record<UploadKind, EntryFilePurpose>;

/** The website refuses entry files until both storage and scanning are ready. */
export function entryFileRefusal(ctx: EntryCapabilities, purpose: string) {
  if (
    !isEntryFilePurpose(purpose) ||
    !isFilePurposeAvailable(purpose, ctx.appEnv)
  ) {
    return "discipline_not_offered" as const;
  }
  const files = { ...ctx.files, appEnv: ctx.appEnv };
  if (
    (purpose === "entry_video" && !canProcess(files, "video")) ||
    (purpose === "entry_document" && !canProcess(files, "essay_pdf"))
  ) {
    return "discipline_not_offered" as const;
  }
  if (
    ctx.storage === unconfiguredStorage ||
    !canUpload(files, purpose) ||
    (ctx.appEnv !== "production" && ctx.scanner === unconfiguredScanner)
  ) {
    return "storage_unavailable" as const;
  }
  return null;
}

export function canSubmitDiscipline(
  ctx: EntryCapabilities,
  discipline: string
) {
  if (discipline === "essay") return true;
  const rule = uploadRuleFor(discipline);
  return (
    rule !== null && !entryFileRefusal(ctx, ENTRY_UPLOAD_PURPOSES[rule.kind])
  );
}
