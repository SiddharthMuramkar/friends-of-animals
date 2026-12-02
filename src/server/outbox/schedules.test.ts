import { describe, expect, it } from "vitest";

import {
  SCHEDULES,
  scheduleProblems,
  type ScheduleDefinition,
} from "./schedules";

const run = async () => {};

function schedule(overrides: Partial<ScheduleDefinition> = {}) {
  return {
    name: "retention.purge_expired",
    run,
    ...overrides,
  } satisfies ScheduleDefinition;
}

describe("SCHEDULES", () => {
  it("is a registry the worker can load as it stands", () => {
    expect(scheduleProblems(SCHEDULES)).toEqual([]);
  });
});

describe("scheduleProblems", () => {
  it("accepts distinctly named schedules", () => {
    expect(
      scheduleProblems([schedule(), schedule({ name: "reports.weekly" })])
    ).toEqual([]);
  });

  it("names a schedule declared twice", () => {
    expect(scheduleProblems([schedule(), schedule()])).toEqual([
      "retention.purge_expired is declared more than once",
    ]);
  });

  it('refuses a name that isn\'t lower case, digits, "_" and "."', () => {
    expect(scheduleProblems([schedule({ name: "Purge expired!" })])).toEqual([
      `"Purge expired!" is not a schedule name (lower case, digits, "_" and "." only)`,
    ]);
  });
});
