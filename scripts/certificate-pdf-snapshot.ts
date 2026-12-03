// Builds the certificate PDF Sandbox snapshot (#358): headless Chromium
// (Playwright's chrome-headless-shell, pinned to the repo's Playwright) and
// the Noto Sans and Noto Sans Devanagari fonts, on Vercel's Ubuntu image.
// The renderer (src/server/ports/pdf-sandbox.ts) starts each certificate's
// Sandbox from the newest snapshot of the Sandbox named below, with no
// network. Rebuild it the same way whenever it expires or Chromium needs
// updating; it holds no FOA data and no credentials.
//
//   pnpm tsx scripts/certificate-pdf-snapshot.ts [sin1|bom1]
//
// On Vercel the OIDC token is used. Locally, set VERCEL_TOKEN,
// VERCEL_TEAM_ID and VERCEL_PROJECT_ID for the project the media consumer
// runs in (the snapshot belongs to that project).

import { Sandbox } from "@vercel/sandbox";

import {
  CERTIFICATE_CHROME,
  CERTIFICATE_PDF_SANDBOX,
} from "../src/server/ports/pdf-sandbox";
import {
  SANDBOX_REGIONS,
  type SandboxRegion,
} from "../src/server/ports/sandbox-runner";
import { boundedSandboxConfig } from "../src/server/ports/sandbox-vercel";

const PLAYWRIGHT = "1.65.1";
/** Hosts the build needs: Ubuntu's mirrors, npm and Playwright's CDN. */
const ALLOW = [
  "archive.ubuntu.com",
  "security.ubuntu.com",
  "registry.npmjs.org",
  "cdn.playwright.dev",
  "playwright.download.prss.microsoft.com",
  "playwright.azureedge.net",
  "playwright-akamai.azureedge.net",
  "playwright-verizon.azureedge.net",
  // Chrome for Testing builds. The build holds no data or credentials.
  "storage.googleapis.com",
];
/** Snapshots last 30 days; rebuild before then. */
const EXPIRATION_MS = 30 * 24 * 3600_000;

const region = (process.argv[2] ?? "sin1") as SandboxRegion;
if (!SANDBOX_REGIONS.includes(region)) throw Error("Use sin1 or bom1");
const credentials = process.env.VERCEL_TOKEN
  ? {
      token: process.env.VERCEL_TOKEN,
      teamId: process.env.VERCEL_TEAM_ID!,
      projectId: process.env.VERCEL_PROJECT_ID!,
    }
  : {};

// Resumes the last build if there is one: every step is safe to repeat.
const sandbox = await Sandbox.getOrCreate({
  ...credentials,
  name: CERTIFICATE_PDF_SANDBOX,
  image: "vercel/sandbox/ubuntu",
  ...boundedSandboxConfig({
    region,
    vcpus: 2,
    timeoutMs: 15 * 60_000,
    network: { allow: ALLOW },
    purpose: "certificate-pdf",
  }),
  snapshotExpiration: EXPIRATION_MS,
});
// An existing Sandbox keeps the settings it was made with: restate them.
await sandbox.update({
  ...credentials,
  networkPolicy: { allow: ALLOW },
  timeout: 15 * 60_000,
  snapshotExpiration: EXPIRATION_MS,
});
const browsers = "/opt/foa-pdf/browsers";
const steps: [string, string[]][] = [
  // The network allow-list passes HTTPS only.
  [
    "sed",
    ["-i", "s#http://#https://#g", "/etc/apt/sources.list.d/ubuntu.sources"],
  ],
  ["apt-get", ["update"]],
  [
    "apt-get",
    [
      "install",
      "-y",
      "--no-install-recommends",
      "fonts-noto-core",
      "nodejs",
      "npm",
    ],
  ],
  [
    "env",
    [
      `PLAYWRIGHT_BROWSERS_PATH=${browsers}`,
      "npx",
      "-y",
      `playwright@${PLAYWRIGHT}`,
      "install",
      "--with-deps",
      "--only-shell",
      "chromium",
    ],
  ],
  [
    "sh",
    [
      "-c",
      `mkdir -p /opt/foa-pdf && ln -sf "$(ls -d ${browsers}/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell | head -1)" ${CERTIFICATE_CHROME} && fc-list | grep -q NotoSansDevanagari`,
    ],
  ],
];
try {
  for (const [cmd, args] of steps) {
    const done = await sandbox.runCommand({
      cmd,
      args,
      sudo: true,
      env: { DEBIAN_FRONTEND: "noninteractive" },
    });
    if (done.exitCode !== 0) {
      console.error(`${cmd} failed (${done.exitCode})`);
      console.error((await done.stderr()).slice(-2000));
      process.exit(1);
    }
  }
  const snapshot = await sandbox.snapshot({ expiration: EXPIRATION_MS });
  console.log(`snapshot ${snapshot.snapshotId} in ${region}`);
} finally {
  await sandbox.stop().catch(() => {});
}
