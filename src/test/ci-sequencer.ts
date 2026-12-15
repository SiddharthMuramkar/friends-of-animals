import { readFileSync } from "node:fs";
import { BaseSequencer, type TestSpecification } from "vitest/node";

function fileWeight(path: string): number {
  const source = readFileSync(path, "utf8");
  const tests = [...source.matchAll(/\b(?:it|test)\s*(?:\(|\.each\()/g)].length;
  const usesDatabase =
    /@\/test\/(?:harness|db)|create(?:Harness|TestDb)\(/.test(source);
  return 6 + tests * (usesDatabase ? 10 : 1);
}

export class CiSequencer extends BaseSequencer {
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
