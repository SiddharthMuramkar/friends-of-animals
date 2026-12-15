import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

import { CiSequencer } from "./src/test/ci-sequencer";

const fromRoot = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // The `@/*` path alias from tsconfig.json.
      { find: /^@\//, replacement: `${fromRoot("./src")}/` },
      // `server-only` throws unless it is bundled for React Server Components,
      // so tests swap it for an empty module.
      {
        find: /^server-only$/,
        replacement: fromRoot("./src/test/server-only.ts"),
      },
    ],
  },
  server: {
    watch: {
      ignored: [".next", ".foa-build", ".claude/worktrees"].map(
        (dir) => `${fromRoot(dir)}/**`
      ),
    },
  },
  test: {
    // PGlite databases are CPU- and memory-heavy. Leave room for the dev server.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 1)),
    sequence: { sequencer: CiSequencer },
    include: [
      "src/**/*.test.{ts,tsx}",
      "scripts/**/*.test.ts",
      "tests/e2e/**/*.test.ts",
      "infra/**/*.test.ts",
    ],
    // Real-Postgres races run apart, in `pnpm test:pg` (vitest.pg.config.ts).
    // Contracts against real providers: `pnpm test:live` (vitest.live.config.ts).
    // The ffmpeg, Poppler and stamp contracts: `pnpm test:media`, with the
    // binaries on PATH (vitest.media.config.ts).
    exclude: [
      ...configDefaults.exclude,
      "**/*.pg.test.ts",
      "**/*.live.test.ts",
      "**/*.media.test.ts",
    ],
    environment: "node",
    // Migrates the PGlite template once per run, before any test file.
    globalSetup: ["src/test/global-setup.ts"],
    setupFiles: ["./src/test/setup.ts"],
  },
});
