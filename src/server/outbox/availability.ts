// Keep unconfigured file work durable but dormant. Ordinary jobs continue
// when any file provider is absent. Downstream pilot tickets replace the
// unconfigured ports; the relay need not change when that happens.
import type { HandlerEnabled } from "./queues";

// These Default handlers cannot complete their effects without private R2.
// Leave DB-only consent/erasure and conditional handlers active; they
// enforce their own storage requirements and bounded retry policies.
const storageHandlers = new Set([
  "certificates.expire_archive",
  "entries.expire_upload_grant",
  "entries.sweep_staged_upload",
  "privacy.build_export",
  "privacy.expire_export",
]);

export type HostedCapabilities = {
  normalStorage: boolean;
  mediaStorage: boolean;
  scan: boolean;
  image: boolean;
  certificatePdf: boolean;
};

export function hostedHandlerEnabled(
  capabilities: HostedCapabilities
): HandlerEnabled {
  return (handler) => {
    switch (handler) {
      case "files.scan_file":
        return capabilities.mediaStorage && capabilities.scan;
      case "files.process_image":
        return capabilities.mediaStorage && capabilities.image;
      case "certificate.render":
        return capabilities.mediaStorage && capabilities.certificatePdf;
      case "certificates.build_archive":
        return capabilities.mediaStorage;
      // The pilot does not support video/PDF uploads or stamped shares.
      case "files.process_video":
      case "files.process_pdf":
      case "stamping.render":
        return false;
      default:
        return !storageHandlers.has(handler) || capabilities.normalStorage;
    }
  };
}
