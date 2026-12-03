import { readFileSync, writeFileSync } from "node:fs";

import { archiveEncryptionKey, decryptArchiveBatch } from "./encryption";

const [objectKey, inputPath, outputPath, ...extra] = process.argv.slice(2);
if (
  !objectKey?.endsWith(".ndjson.gz.enc") ||
  !inputPath ||
  !outputPath ||
  extra.length > 0
) {
  console.error(
    "Usage: pnpm log-archive:decrypt <object key> <encrypted file> <output .gz>"
  );
  process.exitCode = 2;
} else {
  try {
    const decoded = decryptArchiveBatch(
      readFileSync(inputPath),
      archiveEncryptionKey(process.env.ARCHIVE_ENCRYPTION_KEY),
      objectKey
    );
    writeFileSync(outputPath, decoded, { mode: 0o600, flag: "wx" });
  } catch {
    console.error(
      "log-archive: unable to decrypt or create the private output"
    );
    process.exitCode = 1;
  }
}
