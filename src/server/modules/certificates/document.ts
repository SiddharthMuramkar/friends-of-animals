import { eq } from "drizzle-orm";
import type { AppDb } from "../../db/app-db";
import { factsKind } from "../cms/kinds/facts";
import { revisionBodyOf } from "../cms/repository";
import { cmsDocument, type CertificateRow } from "../../db/schema";
import { indianDateAt } from "../registration/domain/calendar-date";
import { verifyPathFor } from "./domain/number";
import type { CertificateType } from "./domain/status";
export type CertificateDocument = {
  number: string;
  type: CertificateType;
  awardPosition: number | null;
  awardLabel: string | null;
  approvedMinutes?: number | null;
  recipientName: string;
  competition: { code: string; name: string } | null;
  issuedOn: { year: number; month: number; day: number };
  verifyUrl: string;
  signatories: { name: string; title: string; sample: boolean }[];
};
export async function readCertificateSignatory(
  db: AppDb,
  { lock = false }: { lock?: boolean } = {}
) {
  // Serialize the final read with publication of a different signatory.
  if (lock)
    await db
      .select({ id: cmsDocument.id })
      .from(cmsDocument)
      .where(eq(cmsDocument.key, "site_facts"))
      .for("share");
  const published = await revisionBodyOf(db, "site_facts", "published");
  const value =
    published && factsKind.sanitize(published.body).certificateSignatory;
  return value?.name && value.title
    ? { name: value.name, title: value.title }
    : undefined;
}

export function certificateDocument(
  row: CertificateRow,
  competition: CertificateDocument["competition"],
  baseUrl: string,
  signatory?: { name: string; title: string }
): CertificateDocument {
  return {
    number: row.number,
    type: row.type,
    awardPosition: row.awardPosition,
    awardLabel: row.awardLabel,
    approvedMinutes: row.approvedMinutesSnapshot,
    recipientName: row.nameSnapshot,
    competition,
    issuedOn: indianDateAt(row.issuedAt),
    verifyUrl: new URL(verifyPathFor(row.number), baseUrl).href,
    signatories: signatory
      ? [{ ...signatory, sample: false }]
      : [
          {
            name: "Sample signatory",
            title: "Friends of Animals",
            sample: true,
          },
        ],
  };
}
