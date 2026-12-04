import { mediaQueueCallback } from "@/server/outbox/vercel-media-worker";

// Keep the hard deadline below the ten-minute scan lease.
export const maxDuration = 240;
export const POST = mediaQueueCallback("scan");
