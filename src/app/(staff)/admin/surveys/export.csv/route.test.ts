import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { person } from "@/server/modules/campaigns/testing";
import { consentCompetition } from "@/server/modules/consent/testing";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import { publishFixture } from "@/server/modules/surveys/testing";
import { createHarness } from "@/test/harness";

import { surveyExportResponse } from "./_lib/response";
import { GET } from "./route";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /admin/surveys/export.csv", () => {
  it("sends Cache-Control: private, no-store on 403 responses from the route handler", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/foa");
    const request = new NextRequest(
      "https://foa.example.test/admin/surveys/export.csv?competitionId=01938a00-0000-7000-8000-000000000001"
    );

    const response = await GET(request);

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("sends Cache-Control: private, no-store on 403, 404, and 200 survey export responses", async () => {
    const h = await createHarness();
    await h.settings.set("surveys.enabled", true);
    const comp = await consentCompetition(h, { fee: 0n });
    const manager = h.as(await signedInWith(h, managerOf(comp.id)));
    const member = h.as(await h.signIn(await h.seed.member()));

    // Unauthorized actor -> 403 with Cache-Control: private, no-store.
    const forbidden = await surveyExportResponse(() =>
      member.exportSurvey({ competitionId: comp.id })
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("cache-control")).toBe("private, no-store");

    // Authorized manager before a survey exists / is sent -> 404 with Cache-Control: private, no-store.
    const notFound = await surveyExportResponse(() =>
      manager.exportSurvey({ competitionId: comp.id })
    );
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("cache-control")).toBe("private, no-store");

    // Once a survey is saved and sent -> 200 CSV with Cache-Control: private, no-store.
    const adult = await person(h, {
      name: "Survey Participant",
      email: "survey-export-route@example.test",
      registerFor: { competition: comp },
    });
    const registrations = await h.as(adult.actor).listMyRegistrations();
    expect(
      await h.as(adult.actor).payForMyRegistration({
        registrationId: registrations[0]!.registrationId,
      })
    ).toMatchObject({ ok: true });
    expect(
      await manager.saveSurvey({
        competitionId: comp.id,
        title: "Feedback",
        questions: [{ text: "How was it?", choices: ["Good", "Great"] }],
      })
    ).toMatchObject({ ok: true });
    await publishFixture(h, comp.id);
    expect(await manager.sendSurvey({ competitionId: comp.id })).toMatchObject({
      ok: true,
      invited: 1,
    });

    const exported = await surveyExportResponse(() =>
      manager.exportSurvey({ competitionId: comp.id })
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("private, no-store");
    expect(exported.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8"
    );
    expect(exported.headers.get("x-content-type-options")).toBe("nosniff");
    expect(exported.headers.get("content-disposition")).toContain(
      "-feedback.csv"
    );
  });
});
