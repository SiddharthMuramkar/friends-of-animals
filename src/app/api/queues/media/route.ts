import {
  sandboxPdfProcessor,
  sandboxVideoProcessor,
} from "@/server/ports/media-sandbox";
import { hostedImageProcessor } from "@/worker-media/hosted-image";
import { hostedStampProcessor } from "@/worker-media/hosted-stamp";
import { mediaQueueCallback } from "@/server/outbox/vercel-media-worker";

// Keep the hard deadline below the default five-minute media lease.
export const maxDuration = 240;
export const POST = mediaQueueCallback("media", {
  images: hostedImageProcessor,
  stamping: hostedStampProcessor,
  video: sandboxVideoProcessor,
  pdf: sandboxPdfProcessor,
});
