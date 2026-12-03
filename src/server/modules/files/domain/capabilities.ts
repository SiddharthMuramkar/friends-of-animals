// The one capability check for file processing (#353). Server actions, use
// cases, forms and the jobs they queue all ask it what this deployment can
// do with files, so nothing is accepted that would then sit unprocessed.
//
//   local, ci   everything: the fakes (or local clamd, disk store, sharp)
//               process every kind of file
//   production  only what is set up and switched on (FILE_PROCESSING,
//               after its staging check): uploads need the website's own
//               storage key and scanning; pictures need image processing
//               too. Videos, essay PDFs, paper consent uploads and every
//               stamped, shared or gallery image stay off in the pilot
//               (#327): an essay is typed.
//
// Pure: no I/O, no "server-only", so forms can import it.

import type { Env, FileProcessingStep } from "@/env.schema";

import {
  DISCIPLINES,
  type Discipline,
} from "../../competitions/domain/vocabulary";
import type { FilePurpose } from "./purposes";

/** What a deployment can do with files. */
export type FileCapability =
  /** Store and scan an upload. */
  | "uploads"
  /** Make a picture's sizes (and remove its metadata). */
  | "pictures"
  | "video"
  | "essay_pdf"
  | "consent_uploads"
  /** Stamped copies: certificate shares, gallery and auction images. */
  | "stamping";

const EVERYTHING: ReadonlySet<FileCapability> = new Set([
  "uploads",
  "pictures",
  "video",
  "essay_pdf",
  "consent_uploads",
  "stamping",
]);

/** What the capability check reads: the environment and, in production,
 * what is set up. */
export type FileProcessingConfig = {
  appEnv: Env["APP_ENV"];
  /**
   * Production only: whether this part holds its own storage key, and the
   * steps switched on (FILE_PROCESSING). Absent: nothing is set up.
   */
  processing?:
    | { storage: boolean; steps: readonly FileProcessingStep[] }
    | undefined;
};

export function fileCapabilities(
  config: FileProcessingConfig
): ReadonlySet<FileCapability> {
  if (config.appEnv !== "production") return EVERYTHING;
  const { storage = false, steps = [] } = config.processing ?? {};
  const capabilities = new Set<FileCapability>();
  if (storage && steps.includes("scan")) {
    capabilities.add("uploads");
    if (steps.includes("images")) capabilities.add("pictures");
  }
  return capabilities;
}

export function canProcess(
  config: FileProcessingConfig,
  capability: FileCapability
): boolean {
  return fileCapabilities(config).has(capability);
}

/** What each purpose's uploads need, beyond being stored and scanned. */
const PURPOSE_NEEDS: Record<FilePurpose, FileCapability> = {
  test_upload: "uploads",
  cms_image: "pictures",
  offline_payment_proof: "uploads",
  consent_form: "consent_uploads",
  entry_image: "pictures",
  directory_document: "uploads",
  adoption_photo: "pictures",
  entry_video: "video",
  entry_document: "essay_pdf",
  offline_donation_proof: "uploads",
  artwork_condition_photo: "uploads",
  certificate_pdf: "uploads",
};

/**
 * Whether an upload for `purpose` may start, or complete: never without
 * storage and scanning, nor without the processing its file needs.
 */
export function canUpload(
  config: FileProcessingConfig,
  purpose: FilePurpose
): boolean {
  const capabilities = fileCapabilities(config);
  return (
    capabilities.has("uploads") && capabilities.has(PURPOSE_NEEDS[purpose])
  );
}

/**
 * Whether a competition may offer `discipline`: videography only where
 * videos are processed. Pictures stay offered (their upload form says when
 * uploads are off) and an essay can always be typed.
 */
export function disciplineOffered(
  config: FileProcessingConfig,
  discipline: string
): boolean {
  return discipline !== "videography" || canProcess(config, "video");
}

/** The disciplines a competition form offers here. */
export function offeredDisciplines(config: FileProcessingConfig): Discipline[] {
  return DISCIPLINES.filter((d) => disciplineOffered(config, d));
}

/** What the seed script stamps with: it never runs on production. */
export const SEED_FILE_PROCESSING: FileProcessingConfig = { appEnv: "local" };
