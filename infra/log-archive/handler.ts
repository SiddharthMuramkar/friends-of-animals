/**
 * The log archive's AWS Lambda entry point (#320), served by a Lambda
 * Function URL in ap-south-1. It adapts the Function URL event to
 * ./receiver.ts and writes batches to S3. Built into one file by
 * `pnpm log-archive:build`; deployed by ./template.json (see ./README.md).
 *
 * It logs only a code and an error class to CloudWatch, never a payload,
 * and nothing it logs goes back to Vercel, so the drain can't feed itself.
 */

import { randomUUID } from "node:crypto";

import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { receiveDrain } from "./receiver";

/** The fields of a Function URL (payload 2.0) event the receiver needs. */
export type FunctionUrlEvent = {
  requestContext: { http: { method: string } };
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
};

export type FunctionUrlResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

const REQUIRED = [
  "DRAIN_SECRET",
  "VERCEL_PROJECT_ID",
  "ARCHIVE_BUCKET",
  "ARCHIVE_PREFIX",
] as const;

type HandlerEnv = Readonly<Record<string, string | undefined>>;

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export function createHandler({
  s3,
  env,
}: {
  s3: S3Client;
  env: HandlerEnv;
}): (event: FunctionUrlEvent) => Promise<FunctionUrlResult> {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`log-archive: missing ${missing.join(", ")}`);
  }
  const config = {
    secret: env.DRAIN_SECRET!,
    projectId: env.VERCEL_PROJECT_ID!,
    prefix: env.ARCHIVE_PREFIX!,
  };
  const bucket = env.ARCHIVE_BUCKET!;

  return async (event) => {
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(event.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    const body = Buffer.from(
      event.body ?? "",
      event.isBase64Encoded ? "base64" : "utf8"
    );
    const response = await receiveDrain(
      { method: event.requestContext.http.method, headers, body },
      config,
      {
        now: () => new Date(),
        id: randomUUID,
        store: {
          async put(key, object) {
            await s3.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: key,
                Body: object,
                ContentType: "application/x-ndjson",
                ContentEncoding: "gzip",
                ServerSideEncryption: "AES256",
                // Never replace an archived batch.
                IfNoneMatch: "*",
              })
            );
            console.info("log-archive: stored");
          },
        },
        onStoreError: (error) =>
          console.error(`log-archive: archive_unavailable ${errorName(error)}`),
      }
    );
    if (response.status !== 200 && response.status !== 500) {
      console.warn(`log-archive: refused ${response.status} ${response.body}`);
    }
    return {
      statusCode: response.status,
      headers: { "content-type": "application/json" },
      body: response.body,
    };
  };
}

let live: ReturnType<typeof createHandler> | undefined;

/** The Lambda handler: `index.handler` in the built bundle. */
export async function handler(
  event: FunctionUrlEvent
): Promise<FunctionUrlResult> {
  live ??= createHandler({ s3: new S3Client({}), env: process.env });
  return live(event);
}
