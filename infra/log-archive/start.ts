import { S3Client } from "@aws-sdk/client-s3";

import { archiveEncryptionKey } from "./encryption";
import { createObjectStore, objectStorageEndpoint } from "./object-store";
import { createArchiveServer } from "./server";

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "")
    throw new Error(`Missing ${name}.`);
  return value;
}

try {
  const secret = required("DRAIN_SECRET");
  if (Buffer.byteLength(secret) < 32)
    throw new Error("DRAIN_SECRET is too short.");
  const projectId = required("VERCEL_PROJECT_ID");
  const prefix = required("ARCHIVE_PREFIX");
  if (!/^[a-z0-9][a-z0-9_/-]{0,94}\/$/.test(prefix)) {
    throw new Error(
      "ARCHIVE_PREFIX must be a scoped prefix ending with a slash."
    );
  }
  const port = Number(process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error("Invalid PORT.");
  const ipSetting = process.env.ARCHIVE_RETAIN_CLIENT_IP;
  if (
    ipSetting !== undefined &&
    ipSetting !== "true" &&
    ipSetting !== "false"
  ) {
    throw new Error("ARCHIVE_RETAIN_CLIENT_IP must be true or false.");
  }
  const client = new S3Client({
    endpoint: objectStorageEndpoint(required("ARCHIVE_OBJECT_ENDPOINT")),
    region: required("ARCHIVE_OBJECT_REGION"),
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
    credentials: {
      accessKeyId: required("ARCHIVE_OBJECT_ACCESS_KEY"),
      secretAccessKey: required("ARCHIVE_OBJECT_SECRET_KEY"),
    },
  });
  const store = createObjectStore(
    client,
    required("ARCHIVE_BUCKET"),
    archiveEncryptionKey(process.env.ARCHIVE_ENCRYPTION_KEY)
  );
  const server = createArchiveServer(
    {
      secret,
      projectId,
      prefix,
      retainClientIp: ipSetting === "true",
    },
    store
  );
  server.on("error", () => {
    console.error("log-archive: listener_failed");
    process.exitCode = 1;
  });
  process.once("SIGTERM", () => {
    server.close(() => client.destroy());
  });
  server.listen(port, "0.0.0.0", () => console.info("log-archive: listening"));
} catch {
  console.error("log-archive: invalid configuration");
  process.exitCode = 1;
}
