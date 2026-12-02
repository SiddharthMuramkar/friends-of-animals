// The outbox module: use cases save events with `emit`, and the relay
// delivers them (the Vercel Queue Worker, the local drain route, `h.drain()`).
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

export { emit } from "./emit";
export type { DomainEvent, EventType, HandlerName } from "./events";
export type { Delivery } from "./handlers";
export {
  DEFAULT_DRAIN_LIMIT,
  drainOutbox,
  DrainNeverIdleError,
  drainUntilIdle,
  listFailedDeliveries,
  type DrainOptions,
  type DrainReport,
  type FailedDelivery,
  type OutboxDeps,
} from "./relay";
export {
  DEDICATED_QUEUES,
  type DedicatedQueue,
  type QueueName,
} from "./queues";
export { DEFAULT_RETRY_POLICY, type RetryPolicy } from "./retry-policy";
// Types only: the SCHEDULES registry imports the modules' schedule
// definitions, and those modules import this barrel, so re-exporting the
// value made an import cycle that failed the hosted nightly callback at
// module evaluation. Tests import SCHEDULES from ./schedules.
export type {
  ScheduleDefinition,
  ScheduleDeps,
  ScheduleJob,
} from "./schedules";
