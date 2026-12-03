import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import { consentLink, otpRateLimit, outbox } from "@/server/db/schema";
import { createHarness } from "@/test/harness";

import {
  COMPETITION_TITLE,
  consentLinkWorld,
  deliveredToken,
  GUARDIAN_EMAIL,
} from "./testing";

describe("a guardian opens and verifies a consent link", () => {
  it("opens without writing, then sends a direct code and spends it on verification", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    const sent = await world.coordinator.sendConsentLink(world.send);
    if (!sent.ok) throw new Error("Could not send a synthetic link");
    await h.drain();
    const token = deliveredToken(h);
    const visitor = h.as(h.visitor());
    const before = await h.db
      .select()
      .from(consentLink)
      .where(eq(consentLink.id, sent.linkId));
    expect(await visitor.viewConsentLink({ token })).toMatchObject({
      status: "sent",
      childFirstName: "Aanya",
      competitionTitle: COMPETITION_TITLE,
      institutionName: "Test School",
      maskedContact: "g***@example.test",
      uses: [
        {
          purpose: "public_display",
          documentId: world.documents.public_display.id,
          version: 1,
          title: "Draft public_display",
        },
        {
          purpose: "social_media",
          documentId: world.documents.social_media.id,
          version: 1,
          title: "Draft social_media",
        },
      ],
    });
    expect(await visitor.viewConsentLink({ token: "malformed" })).toEqual({
      status: "not_found",
    });
    expect(await visitor.viewConsentLink({ token: "z".repeat(43) })).toEqual({
      status: "not_found",
    });
    const after = await h.db
      .select()
      .from(consentLink)
      .where(eq(consentLink.id, sent.linkId));
    expect(JSON.stringify(after) === JSON.stringify(before)).toBe(true);

    const queued = await h.db.select({ id: outbox.id }).from(outbox);
    expect(await visitor.sendConsentLinkCode({ token })).toEqual({ ok: true });
    const code = h.email.codeFor(GUARDIAN_EMAIL);
    if (!code) throw new Error("Could not find the synthetic code");
    expect(h.email.inbox(GUARDIAN_EMAIL)).toHaveLength(2);
    expect(await h.db.select({ id: outbox.id }).from(outbox)).toEqual(queued);
    expect(await visitor.viewConsentLink({ token })).toMatchObject({
      status: "opened",
    });
    expect(await visitor.sendConsentLinkCode({ token })).toEqual({
      ok: false,
      error: "wait",
      retryAt: new Date(h.clock.now().getTime() + 60_000),
    });
    const session = await visitor.verifyConsentLinkCode({ token, code });
    if (!session.ok) throw new Error(`Could not verify: ${session.error}`);
    expect(session.sessionToken.length).toBe(43);
    expect(session.answerBy.getTime() - h.clock.now().getTime()).toBe(
      1_800_000
    );
    expect(await visitor.verifyConsentLinkCode({ token, code })).toMatchObject({
      ok: false,
    });
    expect(
      await visitor.viewConsentLink({
        token,
        sessionToken: session.sessionToken,
      })
    ).toMatchObject({ status: "verified" });
  });

  it("refuses to issue an email code while the sender is unready, without using allowances", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    await world.coordinator.sendConsentLink(world.send);
    await h.drain();
    const token = deliveredToken(h);
    const visitor = h.visitor();
    const paused = createApp({ ...h.deps, emailReady: false }).as(visitor);
    const before = await h.db.select().from(consentLink);
    const allowancesBefore = await h.db.select().from(otpRateLimit);
    const queuedBefore = await h.db.select().from(outbox);

    for (const attempted of [token, "z".repeat(43)]) {
      expect(await paused.sendConsentLinkCode({ token: attempted })).toEqual({
        ok: false,
        error: "email_unavailable",
      });
    }
    expect(h.email.inbox(GUARDIAN_EMAIL)).toHaveLength(1);
    expect(await h.db.select().from(consentLink)).toEqual(before);
    expect(await h.db.select().from(otpRateLimit)).toEqual(allowancesBefore);
    expect(await h.db.select().from(outbox)).toEqual(queuedBefore);

    expect(await h.as(visitor).sendConsentLinkCode({ token })).toEqual({
      ok: true,
    });
    expect(h.email.inbox(GUARDIAN_EMAIL)).toHaveLength(2);
  });

  it("locks the fifth wrong guess and expires a fresh code at ten minutes", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    await world.coordinator.sendConsentLink(world.send);
    await h.drain();
    const token = deliveredToken(h);
    const visitor = h.as(h.visitor());

    await visitor.sendConsentLinkCode({ token });
    const code = h.email.codeFor(GUARDIAN_EMAIL);
    if (!code) throw new Error("Could not find the synthetic code");
    const wrong = code === "000000" ? "111111" : "000000";
    for (const attemptsLeft of [4, 3, 2, 1, 0]) {
      expect(
        await visitor.verifyConsentLinkCode({ token, code: wrong })
      ).toEqual({
        ok: false,
        error: "wrong_code",
        attemptsLeft,
      });
    }
    expect(await visitor.verifyConsentLinkCode({ token, code })).toEqual({
      ok: false,
      error: "code_locked",
    });

    h.clock.advance({ minutes: 1 });
    await visitor.sendConsentLinkCode({ token });
    const fresh = h.email.codeFor(GUARDIAN_EMAIL);
    if (!fresh) throw new Error("Could not find the replacement code");
    h.clock.advance({ minutes: 10 });
    expect(await visitor.verifyConsentLinkCode({ token, code: fresh })).toEqual(
      { ok: false, error: "code_expired" }
    );
  });

  it.each(["email"] as const)(
    "reports the link deadline in the %s code notice when less than a minute remains",
    async (channel) => {
      const h = await createHarness({ now: "2027-01-15T04:30:26.000Z" });
      const world = await consentLinkWorld(h);
      const address = GUARDIAN_EMAIL;
      const latestMessage = () => h.email.lastTo(address);
      const issued = await world.coordinator.sendConsentLink({
        ...world.send,
        channel,
        address,
      });
      if (!issued.ok) throw new Error("Could not issue the fixture link");
      await h.drain();
      const token = /\/consent\/([\w-]{43})/.exec(
        latestMessage()?.text ?? ""
      )?.[1];
      if (!token) throw new Error("Missing the fixture link");
      h.clock.advance({ days: 6, hours: 23, minutes: 59, seconds: 15 });
      const visitor = h.as(h.visitor());
      expect(await visitor.sendConsentLinkCode({ token })).toEqual({
        ok: true,
      });
      const notice = latestMessage()?.text;
      const code = /\b\d{6}\b/.exec(notice ?? "")?.[0];
      if (!code) throw new Error("Missing the fixture code");

      h.clock.advance({ seconds: 45 });
      expect(await visitor.verifyConsentLinkCode({ token, code })).toEqual({
        ok: false,
        error: "expired",
      });
      expect(notice?.replace(code, "[code]")).toMatch(
        /22 January 2027 at 10:00:26\s+am IST/
      );
    }
  );

  it("requires the issuing application's key to verify a guardian code", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    const issued = await world.coordinator.sendConsentLink(world.send);
    if (!issued.ok) throw new Error("Could not issue the synthetic link");
    await h.drain();
    const token = deliveredToken(h);
    const actor = h.visitor();
    const visitor = h.as(actor);
    expect(await visitor.sendConsentLinkCode({ token })).toEqual({ ok: true });
    const code = h.email.codeFor(GUARDIAN_EMAIL);
    if (!code) throw new Error("No synthetic code arrived");

    const differentKey = createApp({
      ...h.deps,
      auth: { ...h.deps.auth, secret: "different-key-for-this-test" },
    }).as(actor);
    const checked = await differentKey.verifyConsentLinkCode({ token, code });
    expect(checked.ok).toBe(false);
    expect(checked).toMatchObject({ error: "wrong_code", attemptsLeft: 4 });
    expect((await visitor.verifyConsentLinkCode({ token, code })).ok).toBe(
      true
    );
  });

  it("caps each link at five codes and the IP at ten across links", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    const visitor = h.as(h.visitor({ ip: "203.0.113.55" }));

    for (let link = 0; link < 2; link++) {
      const address = `guardian.link+${link}@example.test`;
      await world.coordinator.sendConsentLink({ ...world.send, address });
      await h.drain();
      const token = deliveredToken(h, address);
      for (let code = 0; code < 5; code++) {
        expect(await visitor.sendConsentLinkCode({ token })).toEqual({
          ok: true,
        });
        h.clock.advance({ minutes: 1 });
      }
      expect(await visitor.sendConsentLinkCode({ token })).toEqual({
        ok: false,
        error: "too_many_codes",
      });
    }
    await world.coordinator.sendConsentLink(world.send);
    await h.drain();
    const token = deliveredToken(h);
    expect(await visitor.sendConsentLinkCode({ token })).toMatchObject({
      ok: false,
      error: "rate_limited",
      retryAt: expect.any(Date),
    });
    const otherIp = h.as(h.visitor({ ip: "203.0.113.56" }));
    expect(await otherIp.sendConsentLinkCode({ token })).toEqual({ ok: true });
  });

  it("caps codes to the same normalized guardian contact across links and IPs", async () => {
    const h = await createHarness();
    const world = await consentLinkWorld(h);
    const visitor = h.as(h.visitor({ ip: "203.0.113.55" }));

    expect(await world.coordinator.sendConsentLink(world.send)).toMatchObject({
      ok: true,
    });
    await h.drain();
    const first = deliveredToken(h);
    for (let code = 0; code < 5; code++) {
      expect(await visitor.sendConsentLinkCode({ token: first })).toEqual({
        ok: true,
      });
      h.clock.advance({ minutes: 1 });
    }

    expect(
      await world.coordinator.sendConsentLink({
        ...world.send,
        address: ` ${GUARDIAN_EMAIL.toUpperCase()} `,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    const replacement = deliveredToken(h);
    const otherIp = h.as(h.visitor({ ip: "203.0.113.56" }));
    const before = h.email.inbox(GUARDIAN_EMAIL).length;
    const refused = await otherIp.sendConsentLinkCode({ token: replacement });
    expect(refused).toMatchObject({
      ok: false,
      error: "rate_limited",
      retryAt: expect.any(Date),
    });
    expect(h.email.inbox(GUARDIAN_EMAIL)).toHaveLength(before);

    h.clock.advance({ hours: 1 });
    expect(await otherIp.sendConsentLinkCode({ token: replacement })).toEqual({
      ok: true,
    });
  });
});

it("refuses legacy SMS bearer links without changes or sends", async () => {
  const h = await createHarness();
  const world = await consentLinkWorld(h);
  await h.settings.set("sms.enabled", true);
  const issued = await world.coordinator.sendConsentLink(world.send);
  if (!issued.ok) throw new Error("Could not issue fixture link");
  await h.drain();
  const token = deliveredToken(h);
  await h.db
    .update(consentLink)
    .set({ channel: "sms" })
    .where(eq(consentLink.id, issued.linkId));
  const [before] = await h.db
    .select()
    .from(consentLink)
    .where(eq(consentLink.id, issued.linkId));
  const visitor = h.as(h.visitor());
  const refused = { ok: false, error: "not_found" };
  expect(await visitor.viewConsentLink({ token })).toEqual({
    status: "not_found",
  });
  expect(await visitor.sendConsentLinkCode({ token })).toEqual(refused);
  expect(
    await visitor.verifyConsentLinkCode({ token, code: "123456" })
  ).toEqual(refused);
  expect(await visitor.answerConsentLink({ token, answers: {} })).toEqual(
    refused
  );
  const [after] = await h.db
    .select()
    .from(consentLink)
    .where(eq(consentLink.id, issued.linkId));
  expect(after).toEqual(before);
  expect(h.sms.sent).toHaveLength(0);
});

it("permits only a matching verified email when the visitor is signed in", async () => {
  const h = await createHarness();
  const world = await consentLinkWorld(h);
  await world.coordinator.sendConsentLink(world.send);
  await h.drain();
  const token = deliveredToken(h);
  const other = h.as(await h.signIn(await h.seed.member()));
  expect(await other.viewConsentLink({ token })).toEqual({
    status: "not_found",
  });
  expect(await other.sendConsentLinkCode({ token })).toEqual({
    ok: false,
    error: "not_found",
  });
  const matching = h.as(
    await h.signIn(await h.seed.member({ email: GUARDIAN_EMAIL }))
  );
  expect(await matching.sendConsentLinkCode({ token })).toEqual({ ok: true });
  const code = h.email.codeFor(GUARDIAN_EMAIL)!;
  expect(await other.verifyConsentLinkCode({ token, code })).toEqual({
    ok: false,
    error: "not_found",
  });
  const verified = await matching.verifyConsentLinkCode({ token, code });
  expect(verified.ok).toBe(true);
  if (!verified.ok) throw new Error("Could not verify fixture link");
  expect(
    await other.answerConsentLink({
      token,
      sessionToken: verified.sessionToken,
      answers: {},
    })
  ).toEqual({ ok: false, error: "not_found" });
});

it("denies service actors and handles unknown tokens alike for bearer operations", async () => {
  const h = await createHarness();
  const world = await consentLinkWorld(h);
  await world.coordinator.sendConsentLink(world.send);
  await h.drain();
  const token = deliveredToken(h);
  const system = h.as({ kind: "system", process: "cli" });
  await expect(system.viewConsentLink({ token })).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(system.sendConsentLinkCode({ token })).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    system.verifyConsentLinkCode({ token, code: "" })
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    system.answerConsentLink({ token, answers: {} })
  ).rejects.toMatchObject({ code: "forbidden" });
  const visitor = h.as(h.visitor());
  for (const unknown of ["bad", "q".repeat(43)]) {
    await expect(visitor.viewConsentLink({ token: unknown })).resolves.toEqual({
      status: "not_found",
    });
    await expect(
      visitor.sendConsentLinkCode({ token: unknown })
    ).resolves.toEqual({ ok: false, error: "not_found" });
    await expect(
      visitor.verifyConsentLinkCode({ token: unknown, code: "" })
    ).resolves.toEqual({ ok: false, error: "not_found" });
    await expect(
      visitor.answerConsentLink({ token: unknown, answers: {} })
    ).resolves.toEqual({ ok: false, error: "not_found" });
  }
  expect(await visitor.viewConsentLink({ token })).toMatchObject({
    status: "sent",
  });
});
