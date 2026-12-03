import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

import { encryptArchiveBatch } from "./encryption";
import type { ArchiveStore } from "./receiver";

const AMAZON_ENDPOINT =
  /(?:^|\.)(?:amazonaws\.com(?:\.cn)?|amazon\.com|api\.aws|on\.aws|cloudfront\.net)$/i;

/** Never fall back to the SDK's Amazon endpoints or ambient credentials. */
export function objectStorageEndpoint(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    AMAZON_ENDPOINT.test(url.hostname.replace(/\.$/, ""))
  ) {
    throw new Error(
      "ARCHIVE_OBJECT_ENDPOINT must be a non-Amazon HTTPS origin."
    );
  }
  return url.origin;
}

export function createObjectStore(
  client: S3Client,
  bucket: string,
  encryptionKey: Buffer
): ArchiveStore {
  return {
    async put(key, batch) {
      const storedKey = key + ".enc";
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: storedKey,
          Body: encryptArchiveBatch(batch, encryptionKey, storedKey),
          ContentType: "application/octet-stream",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(8_000) }
      );
    },
  };
}
