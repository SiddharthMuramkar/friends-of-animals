import { isNotNull } from "drizzle-orm";
import { expect, it } from "vitest";

import { participantProfile } from "@/server/db/schema";
import {
  guardianEmail,
  schoolWithStudents,
} from "@/server/modules/payments/testing";
import { createHarness } from "@/test/harness";

import {
  backfillGuardianEmailHashes,
  countUnindexedSchoolGuardians,
} from "./guardian-email-hashes";
import { guardianEmailHash } from "./student-profile";

it("indexes the guardian emails of profiles enrolled before the index, once", async () => {
  const h = await createHarness();
  await schoolWithStudents(h, { students: 3 });
  const indexed = async () =>
    (
      await h.db
        .select({ hash: participantProfile.guardianEmailHash })
        .from(participantProfile)
        .where(isNotNull(participantProfile.guardianEmailCiphertext))
    )
      .map(({ hash }) => hash ?? "")
      .sort((a, b) => a.localeCompare(b));
  const expected = [1, 2, 3]
    .map((n) => guardianEmailHash(h.deps.blindIndex, guardianEmail(n)))
    .sort((a, b) => a.localeCompare(b));
  expect(await indexed()).toEqual(expected);

  // As migration 0180 left them.
  await h.db.update(participantProfile).set({ guardianEmailHash: null });
  expect(await countUnindexedSchoolGuardians(h.db)).toBe(3);
  expect(await backfillGuardianEmailHashes(h.deps, { batch: 2 })).toEqual({
    indexed: 3,
  });
  expect(await indexed()).toEqual(expected);
  expect(await countUnindexedSchoolGuardians(h.db)).toBe(0);

  expect(await backfillGuardianEmailHashes(h.deps)).toEqual({ indexed: 0 });
});
