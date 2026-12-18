import { expect, it, vi } from "vitest";

import { canProcess } from "@/server/modules/files/domain/capabilities";
import { SEED_ACCOUNTS } from "@/server/seed/accounts";
import { seedCertificates } from "@/server/seed/certificates";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";
import { seedAuctionResults } from "@/test/seed-auction-results";

import { CertificatesView } from "./certificates-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const noopPrepare = async (_certificateId: string) => {};

it("hides Prepare share image when stamping is off and shows it when stamping is on", async () => {
  const h = await createHarness();
  await seedAuctionResults(h.deps);
  await seedCertificates(h.deps);
  await h.drain();
  const adult = await h.signIn(
    await h.seed.member({ email: SEED_ACCOUNTS.members[0]!.email })
  );
  const rows = await h.as(adult).listMyCertificates();
  const mine = rows.find((row) => row.downloadable && !row.shareReady);
  expect(mine).toBeDefined();
  const target = [mine!];

  const productionCanStamp = canProcess(
    {
      appEnv: "production",
      processing: { storage: true, steps: ["scan", "images"] },
    },
    "stamping"
  );
  expect(productionCanStamp).toBe(false);

  const whenOff = await renderHtml(
    <CertificatesView
      rows={target}
      canPrepareShare={productionCanStamp}
      prepareShare={noopPrepare}
    />
  );
  expect(visibleText(whenOff)).toContain("Download PDF");
  expect(visibleText(whenOff)).toContain("Verify certificate");
  expect(visibleText(whenOff)).not.toContain("Prepare share image");

  const prodStampingEnabled = canProcess(
    {
      appEnv: "production",
      processing: { storage: true, steps: ["scan", "images", "stamping"] },
    },
    "stamping"
  );
  expect(prodStampingEnabled).toBe(true);

  const whenOn = await renderHtml(
    <CertificatesView
      rows={target}
      canPrepareShare={prodStampingEnabled}
      prepareShare={noopPrepare}
    />
  );
  expect(visibleText(whenOn)).toContain("Prepare share image");

  // Once a share image already exists, its download link remains available.
  const prodApp = h.as(adult);
  expect(
    await prodApp.requestCertificateShare({ certificateId: mine!.id })
  ).toMatchObject({ ok: true });
  await h.drain();
  const readyRow = (await h.as(adult).listMyCertificates()).find(
    (row) => row.id === mine!.id
  );
  expect(readyRow).toMatchObject({ shareReady: true });
  const whenReady = await renderHtml(
    <CertificatesView
      rows={[readyRow!]}
      canPrepareShare={false}
      prepareShare={noopPrepare}
    />
  );
  expect(visibleText(whenReady)).toContain("Download share image (PNG)");
  expect(visibleText(whenReady)).not.toContain("Prepare share image");
});
