import { expect, it, vi } from "vitest";

import { messages } from "@/i18n/messages";
import {
  guardianEmail,
  schoolWithStudents,
} from "@/server/modules/payments/testing";
import { createHarness, type Harness } from "@/test/harness";
import { solvedHumanCheck } from "@/test/human-check";
import { renderHtml, visibleText } from "@/test/render";

import { loadGuardianWithdrawal } from "../_lib/outcomes";
import { GuardianWithdrawalView } from "./withdrawal-view";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const words = messages.guardianConsent.withdrawal;

async function sessionFor(h: Harness, email: string) {
  const visitor = h.visitor();
  const humanCheck = await solvedHumanCheck(h, visitor);
  await h.as(visitor).requestGuardianWithdrawalCode({ email, humanCheck });
  const verified = await h.as(visitor).verifyGuardianWithdrawalCode({
    email,
    code: h.email.codeFor(email)!,
  });
  if (!verified.ok) throw new Error(verified.error);
  return verified.sessionToken;
}

it("directs guardians to the school when codes and FOA contacts are unavailable", async () => {
  const h = await createHarness({ appEnv: "production", emailReady: false });
  const state = await loadGuardianWithdrawal(h.as(h.visitor()), undefined);
  const html = await renderHtml(<GuardianWithdrawalView state={state} />);
  const text = visibleText(html);

  for (const line of [
    words.intro,
    words.school,
    words.privacy,
    words.unavailable,
  ])
    expect(text).toContain(line);
  expect(html).not.toContain("<form");
  expect(html).not.toContain('href="/contact"');
  expect(text).not.toContain(words.online.emailStep);
});

it("asks for the guardian's email, and sends phone-only families to the school or FOA", async () => {
  const h = await createHarness();
  const state = await loadGuardianWithdrawal(h.as(h.visitor()), undefined);
  const html = await renderHtml(<GuardianWithdrawalView state={state} />);
  const text = visibleText(html);

  expect(text).toContain(words.online.intro);
  expect(html).toMatch(
    /<input[^>]*type="email"[^>]*name="email"|<input[^>]*name="email"[^>]*type="email"/
  );
  expect(text).toContain(words.online.sendCode);
  expect(text).toContain(words.online.phoneOnly);
  expect(text).toContain(words.school);
});

it("shows a verified guardian only each child's first name and school, with what can be withdrawn", async () => {
  const h = await createHarness();
  await schoolWithStudents(h, { students: 2 });
  const app = h.as(h.visitor());
  const sessionToken = await sessionFor(h, guardianEmail(1));
  const state = await loadGuardianWithdrawal(app, sessionToken);
  if (state.step !== "verified") throw new Error(state.step);
  const [child] = state.children;

  const html = await renderHtml(
    <GuardianWithdrawalView state={state} done="participation" />
  );
  const text = visibleText(html);
  expect(text).toContain("Student");
  expect(text).toContain("Test School");
  // No surname, and no other guardian's child.
  expect(text).not.toContain("Rao");
  expect(html.match(/name="childId"/g)).toHaveLength(1);
  expect(html).toContain(`value="${child!.childId}"`);
  expect(text).toContain("Withdraw Student from school competitions");
  expect(text).not.toContain("Withdraw consent to show");
  expect(text).toContain(words.online.verified.done.participation);
  expect(text).toContain(words.online.verified.finish);

  // Once withdrawn, the button goes.
  expect(
    await app.withdrawAsGuardian({
      sessionToken,
      childId: child!.childId,
      purpose: "participation",
    })
  ).toEqual({ ok: true, changed: true });
  const after = visibleText(
    await renderHtml(
      <GuardianWithdrawalView
        state={await loadGuardianWithdrawal(app, sessionToken)}
      />
    )
  );
  expect(after).not.toContain("Withdraw Student from school competitions");
  expect(after).toContain("Nothing is left to withdraw online for Student.");
});

it("tells an address with no children to ask the school or FOA", async () => {
  const h = await createHarness();
  await schoolWithStudents(h, { students: 1 });
  const app = h.as(h.visitor());
  const state = await loadGuardianWithdrawal(
    app,
    await sessionFor(h, "nobody@example.test")
  );
  expect(state).toMatchObject({ step: "verified", children: [] });

  const html = await renderHtml(<GuardianWithdrawalView state={state} />);
  const text = visibleText(html);
  expect(text).toContain(words.online.verified.none.title);
  expect(text).toContain(words.online.verified.none.body);
  expect(text).toContain(words.school);
  expect(html).not.toContain('name="childId"');
});
