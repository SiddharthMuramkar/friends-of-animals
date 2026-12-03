import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { buildLogArchive } from "./build";

it("builds one runnable receiver bundle with FOA's route templates", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "foa-log-archive-"));
  try {
    const receiver = await buildLogArchive(dir);
    expect(receiver).toBe(path.join(dir, "receiver.cjs"));
    expect(readdirSync(dir)).toEqual(["receiver.cjs"]);
    expect(readFileSync(receiver, "utf8")).toContain("/receipts/[token]");

    const processResult = spawnSync(process.execPath, [receiver], {
      cwd: dir,
      env: { NODE_ENV: "test" },
      encoding: "utf8",
      timeout: 5_000,
    });
    expect(processResult.status).toBe(1);
    expect(processResult.stderr.trim()).toBe(
      "log-archive: invalid configuration"
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});
