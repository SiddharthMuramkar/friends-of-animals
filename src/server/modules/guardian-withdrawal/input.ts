// The fields a guardian types, as each use case parses them. A malformed
// field is refused as `invalid_input` before anything is looked up, so the
// answer never depends on what is recorded under an address.

import { z } from "zod";

import { normaliseEmailAddress } from "../../ports/email";
import { normaliseOneTimeCode } from "../consent-links/domain/one-time-code";

/** A well-formed address, trimmed and lower-cased. */
export const guardianAddress = z
  .string()
  .max(320)
  .transform(normaliseEmailAddress)
  .pipe(z.email().max(254));

/** Six digits, with any spaces taken out. */
export const oneTimeCode = z
  .string()
  .max(64)
  .transform(normaliseOneTimeCode)
  .pipe(z.string());
