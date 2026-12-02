/**
 * Builds the log archive's Lambda package (#320): ./handler.ts and what it
 * imports, bundled by esbuild into one `index.mjs`, zipped as
 * `log-archive.zip`. The S3 client is left out: the Lambda Node.js runtime
 * provides it.
 *
 *   pnpm log-archive:build            # writes infra/log-archive/dist/
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

import { build } from "esbuild";

import { appRouteTemplates } from "./route-templates";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * A zip archive holding `files`, each deflated. Enough of the format
 * (APPNOTE 6.3) for one small Lambda package: no zip64, no directories.
 */
export function zip(files: Record<string, Uint8Array>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  // 1980-01-01 00:00, so the same code always gives the same zip.
  const dosTime = 0;
  const dosDate = (0 << 9) | (1 << 5) | 1;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Bundles and zips the receiver into `outDir`; returns the zip's path. */
export async function buildLogArchive(outDir: string): Promise<string> {
  const result = await build({
    entryPoints: [path.join(here, "handler.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node24",
    external: ["@aws-sdk/*"],
    define: {
      LOG_ARCHIVE_ROUTE_TEMPLATES: JSON.stringify(appRouteTemplates()),
    },
    legalComments: "none",
    logLevel: "silent",
  });
  const code = result.outputFiles[0]!.contents;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "index.mjs"), code);
  const zipPath = path.join(outDir, "log-archive.zip");
  writeFileSync(zipPath, zip({ "index.mjs": code }));
  return zipPath;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const zipPath = await buildLogArchive(path.join(here, "dist"));
  console.log(`Built ${path.relative(process.cwd(), zipPath)}`);
}
