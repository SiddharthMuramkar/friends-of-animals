import { describe, expect, it } from "vitest";

import { isValidWebhookSignature } from "../src/server/ports/razorpay/signature";
import {
  checkRazorpayKeys,
  checkHealth,
  checkPageMentions,
  checkResendDns,
  type DnsLookup,
  deploymentOrigin,
  missingVercelEnv,
  probeWebhook,
  razorpayKeyIdProblem,
} from "./open-donations-checks";

const KEYS = { keyId: "rzp_test_AbCdEf1234567890", keySecret: "s3cret-pair" };

/** A Razorpay API that knows one key pair and lists no orders. */
function razorpayApi(known = KEYS): typeof fetch {
  return async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const expected = `Basic ${Buffer.from(`${known.keyId}:${known.keySecret}`).toString("base64")}`;
    if (new Headers(init?.headers).get("authorization") !== expected) {
      return Response.json(
        {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "Authentication failed",
          },
        },
        { status: 401 }
      );
    }
    if (
      (init?.method ?? "GET") !== "GET" ||
      !url.startsWith("https://api.razorpay.com/v1/orders?")
    ) {
      return new Response(null, { status: 404 });
    }
    return Response.json({ entity: "collection", count: 0, items: [] });
  };
}

describe("razorpayKeyIdProblem", () => {
  it("takes a live key id for live and a test key id for test", () => {
    expect(
      razorpayKeyIdProblem("live", "rzp_live_AbCdEf1234567890")
    ).toBeNull();
    expect(
      razorpayKeyIdProblem("test", "rzp_test_AbCdEf1234567890")
    ).toBeNull();
  });

  it("refuses a test key id in live mode and a live one in test mode", () => {
    expect(razorpayKeyIdProblem("live", "rzp_test_AbCdEf1234567890")).toMatch(
      /rzp_live_/
    );
    expect(razorpayKeyIdProblem("test", "rzp_live_AbCdEf1234567890")).toMatch(
      /rzp_test_/
    );
  });

  it("refuses what isn't a key id, without repeating it", () => {
    const problem = razorpayKeyIdProblem("live", "rzp_live_x y");
    expect(problem).not.toBeNull();
    expect(problem).not.toContain("x y");
    expect(razorpayKeyIdProblem("live", "")).not.toBeNull();
  });
});

describe("checkRazorpayKeys", () => {
  it("passes when Razorpay accepts the key pair", async () => {
    const check = await checkRazorpayKeys(KEYS, razorpayApi());
    expect(check.ok).toBe(true);
  });

  it("fails when Razorpay refuses the pair, without repeating the secret", async () => {
    const check = await checkRazorpayKeys(
      { ...KEYS, keySecret: "wrong-secret" },
      razorpayApi()
    );
    expect(check.ok).toBe(false);
    expect(check.detail).toMatch(/refused/);
    expect(check.detail).not.toContain("wrong-secret");
  });

  it("fails when Razorpay can't be reached", async () => {
    const check = await checkRazorpayKeys(KEYS, () =>
      Promise.reject(new TypeError("fetch failed"))
    );
    expect(check).toEqual({
      ok: false,
      detail: expect.stringMatching(/reach/) as string,
    });
  });
});

describe("deploymentOrigin", () => {
  it("takes an https origin and drops a path or trailing slash", () => {
    expect(deploymentOrigin("https://friendsofanimals.dev/")).toBe(
      "https://friendsofanimals.dev"
    );
    expect(deploymentOrigin("https://foa-rehearsal.vercel.app/donate")).toBe(
      "https://foa-rehearsal.vercel.app"
    );
  });

  it("refuses plain http and what isn't a URL", () => {
    expect(deploymentOrigin("http://friendsofanimals.dev")).toBeNull();
    expect(deploymentOrigin("friendsofanimals.dev")).toBeNull();
  });
});

/** A deployment whose webhook route checks signatures with `secret`. */
function deployment(options: {
  secret: string | null;
  bypass?: string;
  seen?: string[];
}): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (
      options.bypass !== undefined &&
      request.headers.get("x-vercel-protection-bypass") !== options.bypass
    ) {
      return new Response(null, { status: 401 });
    }
    if (
      request.method !== "POST" ||
      new URL(request.url).pathname !== "/api/webhooks/razorpay"
    ) {
      return new Response(null, { status: 404 });
    }
    const body = await request.text();
    options.seen?.push(body);
    const genuine =
      options.secret !== null &&
      isValidWebhookSignature(
        body,
        request.headers.get("x-razorpay-signature"),
        options.secret
      );
    return new Response(null, { status: genuine ? 200 : 400 });
  };
}

describe("probeWebhook", () => {
  const origin = "https://friendsofanimals.dev";

  it("passes when the deployment accepts a body signed with the secret", async () => {
    const check = await probeWebhook(
      { origin, webhookSecret: "whsec-one" },
      deployment({ secret: "whsec-one" })
    );
    expect(check.ok).toBe(true);
  });

  it("fails when the deployment holds another secret or none", async () => {
    for (const secret of ["whsec-other", null]) {
      const check = await probeWebhook(
        { origin, webhookSecret: "whsec-one" },
        deployment({ secret })
      );
      expect(check.ok).toBe(false);
      expect(check.detail).toMatch(/RAZORPAY_WEBHOOK_SECRET/);
      expect(check.detail).not.toContain("whsec-one");
    }
  });

  it("sends the same probe every time, so a repeat is a duplicate", async () => {
    const seen: string[] = [];
    const fetchImpl = deployment({ secret: "whsec-one", seen });
    await probeWebhook({ origin, webhookSecret: "whsec-one" }, fetchImpl);
    await probeWebhook({ origin, webhookSecret: "whsec-one" }, fetchImpl);
    const [first, second] = seen;
    expect(first).toBe(second);
    expect(JSON.parse(first!)).toMatchObject({ event: "foa.setup_probe" });
  });

  it("passes a protected Preview's bypass header and says when it is missing", async () => {
    const protectedPreview = deployment({ secret: "whsec-one", bypass: "byp" });
    expect(
      (
        await probeWebhook(
          { origin, webhookSecret: "whsec-one", bypassSecret: "byp" },
          protectedPreview
        )
      ).ok
    ).toBe(true);
    const refused = await probeWebhook(
      { origin, webhookSecret: "whsec-one" },
      protectedPreview
    );
    expect(refused.ok).toBe(false);
    expect(refused.detail).toMatch(/protect/i);
  });
});

describe("missingVercelEnv", () => {
  // What `vercel env ls production` prints (66.6.0): a table whose first
  // column is the name; values are never shown.
  const listed = [
    "",
    " name                      value               environments        created",
    " RAZORPAY_KEY_ID           Encrypted           Production          1m ago",
    " RAZORPAY_KEY_SECRET       Encrypted           Production          1m ago",
    " RESEND_API_KEY            Encrypted           Production          3d ago",
    " RESEND_REPLY_TO_OLD       Encrypted           Production          9d ago",
    "",
  ].join("\n");

  it("names the variables the list doesn't have", () => {
    expect(
      missingVercelEnv(listed, [
        "RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_WEBHOOK_SECRET",
        "RESEND_API_KEY",
        "RESEND_REPLY_TO",
      ])
    ).toEqual(["RAZORPAY_WEBHOOK_SECRET", "RESEND_REPLY_TO"]);
  });

  it("finds nothing missing in a complete list", () => {
    expect(missingVercelEnv(listed, ["RESEND_API_KEY"])).toEqual([]);
  });
});

describe("checkResendDns", () => {
  // The records Resend's Records tab gives for a domain with the default
  // Return-Path `send` (resend.com/docs/add-a-domain).
  const verified: Record<string, { txt?: string[][]; mx?: string[] }> = {
    "resend._domainkey.friendsofanimals.dev": {
      txt: [["p=MIGfMA0GCSqGSIb3DQEB", "AQUAA4GNADCBiQKBgQC"]],
    },
    "send.friendsofanimals.dev": {
      txt: [["v=spf1 include:amazonses.com ~all"]],
      mx: ["feedback-smtp.ap-northeast-1.amazonses.com"],
    },
    "_dmarc.friendsofanimals.dev": { txt: [["v=DMARC1; p=none;"]] },
  };

  function dns(records: typeof verified): DnsLookup {
    const missing = () =>
      Promise.reject(
        Object.assign(new Error("queryTxt ENOTFOUND"), { code: "ENOTFOUND" })
      );
    return {
      resolveTxt: (name) => {
        const txt = records[name]?.txt;
        return txt ? Promise.resolve(txt) : missing();
      },
      resolveMx: (name) => {
        const mx = records[name]?.mx;
        return mx
          ? Promise.resolve(mx.map((exchange) => ({ exchange, priority: 10 })))
          : missing();
      },
    };
  }

  it("passes when DKIM and the Return-Path's SPF records resolve", async () => {
    const check = await checkResendDns("friendsofanimals.dev", dns(verified));
    expect(check.ok).toBe(true);
  });

  it("names each required record that doesn't resolve", async () => {
    const check = await checkResendDns(
      "friendsofanimals.dev",
      dns({ "send.friendsofanimals.dev": { txt: [["v=spf1 -all"]] } })
    );
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("resend._domainkey.friendsofanimals.dev");
    expect(check.detail).toContain("MX send.friendsofanimals.dev");
    expect(check.detail).toContain("TXT send.friendsofanimals.dev");
  });

  it("passes without DMARC but recommends it", async () => {
    const { "_dmarc.friendsofanimals.dev": _, ...withoutDmarc } = verified;
    const check = await checkResendDns(
      "friendsofanimals.dev",
      dns(withoutDmarc)
    );
    expect(check.ok).toBe(true);
    expect(check.detail).toMatch(/DMARC/);
  });
});

/** A deployment serving `pages` (path → status and body). */
function site(
  pages: Record<string, { status: number; body: string }>,
  bypass?: string
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (
      bypass !== undefined &&
      request.headers.get("x-vercel-protection-bypass") !== bypass
    ) {
      return new Response(null, { status: 401 });
    }
    const page = pages[new URL(request.url).pathname];
    return page
      ? new Response(page.body, { status: page.status })
      : new Response("Not found", { status: 404 });
  };
}

describe("checkHealth", () => {
  const origin = "https://friendsofanimals.dev";

  it("passes when /api/health reports ok with the database ready", async () => {
    const fetchImpl = site({
      "/api/health": {
        status: 200,
        body: '{"status":"ok","db":{"ok":true,"ms":4},"facts":"complete"}',
      },
    });
    expect((await checkHealth({ origin }, fetchImpl)).ok).toBe(true);
  });

  it("fails when the database isn't ready", async () => {
    const fetchImpl = site({
      "/api/health": {
        status: 503,
        body: '{"status":"degraded","db":{"ok":false}}',
      },
    });
    const check = await checkHealth({ origin }, fetchImpl);
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("503");
  });

  it("passes the bypass header to a protected Preview", async () => {
    const fetchImpl = site(
      {
        "/api/health": {
          status: 200,
          body: '{"status":"ok","db":{"ok":true}}',
        },
      },
      "byp"
    );
    expect((await checkHealth({ origin }, fetchImpl)).ok).toBe(false);
    expect(
      (await checkHealth({ origin, bypassSecret: "byp" }, fetchImpl)).ok
    ).toBe(true);
  });
});

describe("checkPageMentions", () => {
  const origin = "https://friendsofanimals.dev";

  it("passes when the page names every processor", async () => {
    const fetchImpl = site({
      "/privacy": {
        status: 200,
        body: "<p>Payments go through Razorpay; receipts are emailed by Resend.</p>",
      },
    });
    const check = await checkPageMentions(
      { origin },
      "/privacy",
      ["Razorpay", "Resend"],
      fetchImpl
    );
    expect(check.ok).toBe(true);
  });

  it("names the words the page lacks", async () => {
    const fetchImpl = site({
      "/privacy": { status: 200, body: "<p>Payments go through Razorpay.</p>" },
    });
    const check = await checkPageMentions(
      { origin },
      "/privacy",
      ["Razorpay", "Resend"],
      fetchImpl
    );
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("Resend");
    expect(check.detail).not.toContain("Razorpay,");
  });

  it("fails on a page that doesn't answer 200", async () => {
    const check = await checkPageMentions(
      { origin },
      "/privacy",
      ["Razorpay"],
      site({})
    );
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("404");
  });
});
