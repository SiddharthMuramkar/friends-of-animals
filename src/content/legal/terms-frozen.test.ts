import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

/**
 * FOA's lawyer approved this exact text. Changing a word needs a new
 * approval first; then update this hash in the same pull request.
 */
const APPROVED =
  "5e0bc4398565b3f8a84b8331efe6b78e2a0a447a32770a2bd87c874a74d38762";

it("keeps the terms exactly as the lawyer approved them", () => {
  const text = readFileSync(
    path.join(process.cwd(), "src/content/legal/terms.ts")
  );
  expect(createHash("sha256").update(text).digest("hex")).toBe(APPROVED);
});
