import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const fromRoot = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

function fileWeight(path: string): number {
  const source = readFileSync(path, "utf8");
  const tests = [...source.matchAll(/\b(?:it|test)\s*(?:\(|\.each\()/g)].length;
  const usesDatabase =
    /@\/test\/(?:harness|db)|create(?:Harness|TestDb)\(/.test(source);
  return 6 + tests * (usesDatabase ? 10 : 1);
}

class CiSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const shard = this.ctx.config.shard;
    if (!shard) return files;

    // PGlite setup makes database cases much slower than pure assertions.
    // Spread the estimated work across shards, with no stored timings to update.
    const weighted = files
      .map((file) => ({ file, weight: fileWeight(file.moduleId) }))
      .sort(
        (a, b) =>
          b.weight - a.weight || a.file.moduleId.localeCompare(b.file.moduleId)
      );
    const buckets = Array.from({ length: shard.count }, () => ({
      files: [] as TestSpecification[],
      weight: 0,
    }));
    for (const { file, weight } of weighted) {
      const lightest = buckets.reduce((best, bucket) =>
        bucket.weight < best.weight ? bucket : best
      );
      lightest.files.push(file);
      lightest.weight += weight;
    }
    return buckets[shard.index - 1].files;
  }
}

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
    // A PGlite case that seeds and re-seeds takes 4-5.5s on a GitHub runner
    // with one worker, so the 5s default fails healthy tests at random.
    testTimeout: 15_000,
    // Migrates the PGlite template once per run, before any test file.
    globalSetup: ["src/test/global-setup.ts"],
    setupFiles: ["./src/test/setup.ts"],
  },
});
