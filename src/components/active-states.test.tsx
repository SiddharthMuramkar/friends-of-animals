import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Impact } from "@/content/sample/model";
import { renderHtml } from "@/test/render";

import { EventInfo, type PublicEvent } from "./events/event-info";
import { DesktopNavView, MenuLinksView, MobileMenu } from "./header-nav";
import { AuthFrame } from "./layout/auth-frame";
import { ConsentPolicyLink } from "./legal/consent-policy-link";
import { LegalSectionsText } from "./legal/legal-text";
import { BadgeConstellation } from "./showcase/badge-constellation";
import { ImpactCounters } from "./showcase/impact-counters";
import { SeasonalCard } from "./showcase/seasonal-card";
import { TwoDoors } from "./showcase/two-doors";
import { SiteHeader } from "./site-header";
import { Breadcrumbs } from "./site/breadcrumbs";
import { ContactFact } from "./site/contact-fact";
import { Disclosure } from "./site/disclosure";
import { inlineLink, linkPressed } from "./site/link-styles";
import { SkipLink } from "./site/skip-link";
import { AnswerForm } from "./surveys/answer-form";
import { ThemeSwitch, ThemeToggle } from "./theme-toggle";
import { WorkspaceFrame } from "./workspace/workspace-frame";
import {
  MobileWorkspaceNav,
  WorkspaceNavView,
} from "./workspace/workspace-nav";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

const THEME_LABELS = {
  toDark: "Switch to dark theme",
  toLight: "Switch to light theme",
  dark: "Dark",
  light: "Light",
};

const NAV_ITEMS = [
  { href: "/competitions", label: "Take part" },
  { href: "/about", label: "About" },
];

describe("shared component light- and dark-safe :active feedback", () => {
  it("adds pressed states to Disclosure, Breadcrumbs, ContactFact, and SkipLink", async () => {
    const disclosureHtml = renderToStaticMarkup(
      <Disclosure summary="Read more">
        <p>Body</p>
      </Disclosure>
    );
    expect(disclosureHtml).toContain("active:bg-surface-muted");
    expect(disclosureHtml).toContain("dark:active:bg-surface-raised");
    expect(disclosureHtml).toContain(
      "has-[&gt;summary:active]:border-border-strong"
    );

    const breadcrumbsHtml = await renderHtml(
      <Breadcrumbs
        ancestors={[{ href: "/", label: "Home" }]}
        current={{ href: "/about", label: "About" }}
      />
    );
    expect(breadcrumbsHtml).toContain("active:text-link-hover");
    expect(breadcrumbsHtml).toContain("active:underline");
    expect(breadcrumbsHtml).toContain("active:opacity-80");
    expect(breadcrumbsHtml).toContain("active:decoration-3");

    const contactHtml = await renderHtml(
      <ContactFact kind="email" fact="hello@example.org" />
    );
    expect(contactHtml).toContain("active:text-link-hover");
    expect(contactHtml).toContain("active:decoration-3");

    const skipHtml = renderToStaticMarkup(
      <SkipLink>Skip to main content</SkipLink>
    );
    expect(skipHtml).toContain("active:bg-primary-hover");
    expect(skipHtml).toContain("dark:active:brightness-110");
  });

  it("adds pressed states and dark-safe teal rings across showcase components", async () => {
    const doorsHtml = await renderHtml(<TwoDoors id="active-doors" />);
    expect(doorsHtml).toContain("active:after:bg-black/8");
    expect(doorsHtml).toContain("dark:active:after:bg-white/8");
    expect(doorsHtml).toContain("active:border-border-strong");
    expect(doorsHtml).toContain("motion-safe:active:scale-[0.99]");

    const seasonalHtml = await renderHtml(
      <SeasonalCard id="active-seasonal" interactive />
    );
    expect(seasonalHtml).toContain("dark:hover:ring-teal-300");
    expect(seasonalHtml).toContain("active:ring-teal-700");
    expect(seasonalHtml).toContain("dark:active:ring-teal-300");
    expect(seasonalHtml).toContain("active:bg-surface-muted");
    expect(seasonalHtml).toContain("dark:active:bg-surface-raised");
    expect(seasonalHtml).toContain("has-checked:active:bg-teal-800");
    expect(seasonalHtml).toContain("dark:has-checked:active:brightness-110");

    const badgesHtml = await renderHtml(
      <BadgeConstellation id="active-badges" />
    );
    expect(badgesHtml).toContain("active:bg-surface-muted");
    expect(badgesHtml).toContain("dark:active:bg-surface-raised");
    expect(badgesHtml).toContain(
      "motion-safe:has-[&gt;summary:active]:scale-[0.98]"
    );

    const impact: Impact = {
      asOf: "2026-01-15",
      counters: [{ key: "participants", value: 120 }],
    };
    const countersHtml = await renderHtml(<ImpactCounters impact={impact} />);
    expect(countersHtml).toContain("active:text-link-hover");
    expect(countersHtml).toContain("active:decoration-3");
  });

  it("adds pressed states to ThemeToggle, ThemeSwitch, SiteHeader, and HeaderNav", async () => {
    const defaultToggle = renderToStaticMarkup(
      <ThemeToggle labels={THEME_LABELS} />
    );
    const glassToggle = renderToStaticMarkup(
      <ThemeToggle labels={THEME_LABELS} surface="glass" />
    );
    const defaultSwitch = renderToStaticMarkup(
      <ThemeSwitch label="Dark theme" />
    );
    const glassSwitch = renderToStaticMarkup(
      <ThemeSwitch label="Dark theme" surface="glass" />
    );
    for (const html of [
      defaultToggle,
      glassToggle,
      defaultSwitch,
      glassSwitch,
    ]) {
      expect(html).toContain("active:bg-black/10");
      expect(html).toContain("dark:active:bg-white/10");
      expect(html).toContain("active:opacity-85");
    }

    const headerHtml = await renderHtml(<SiteHeader anonymous />);
    expect(headerHtml).toContain("active:bg-black/10");
    expect(headerHtml).toContain("dark:active:bg-white/10");
    expect(headerHtml).toContain("active:opacity-80");

    const desktopHtml = renderToStaticMarkup(
      <DesktopNavView items={NAV_ITEMS} label="Main" pathname="/about" />
    );
    const menuHtml = renderToStaticMarkup(
      <MenuLinksView
        items={NAV_ITEMS}
        donateHref="/donate"
        pathname="/about"
        close={() => {}}
      />
    );
    const mobileMenuHtml = renderToStaticMarkup(
      <MobileMenu
        items={NAV_ITEMS}
        donateHref="/donate"
        labels={{
          home: "Home",
          menu: "Menu",
          close: "Close",
          nav: "Main",
          donate: "Donate",
          theme: "Dark theme",
        }}
      />
    );
    expect(desktopHtml).toContain("active:bg-black/10");
    expect(desktopHtml).toContain("dark:active:bg-white/10");
    expect(menuHtml).toContain("active:bg-black/10");
    expect(menuHtml).toContain("dark:active:bg-white/10");
    expect(mobileMenuHtml).toContain("motion-safe:active:scale-[0.97]");
    expect(mobileMenuHtml).toContain("active:opacity-80");
  });

  it("adds pressed states to WorkspaceNav, WorkspaceFrame, and AuthFrame", async () => {
    const groups = [
      {
        title: "Account",
        items: [{ href: "/dashboard", label: "Dashboard" }],
      },
    ];
    const navHtml = renderToStaticMarkup(
      <WorkspaceNavView
        groups={groups}
        label="Workspace"
        pathname="/dashboard"
      />
    );
    expect(navHtml).toContain("active:bg-surface-muted");
    expect(navHtml).toContain("dark:active:bg-surface-raised");
    expect(navHtml).toContain("active:text-ink");

    const mobileNavHtml = renderToStaticMarkup(
      <MobileWorkspaceNav
        groups={groups}
        label="Workspace"
        menu="Menu"
        closeMenu="Close"
      />
    );
    expect(mobileNavHtml).toContain("active:border-ink");
    expect(mobileNavHtml).toContain("dark:active:bg-surface-raised");
    expect(mobileNavHtml).toContain("motion-safe:active:scale-[0.95]");

    const workspaceHtml = await renderHtml(
      <WorkspaceFrame kind="member" authenticated={false}>
        <p>Body</p>
      </WorkspaceFrame>
    );
    expect(workspaceHtml).toContain("active:opacity-80");
    expect(workspaceHtml).toContain("active:underline");

    const authHtml = await renderHtml(
      <AuthFrame>
        <p>Sign in</p>
      </AuthFrame>
    );
    expect(authHtml).toContain("active:bg-surface");
    expect(authHtml).toContain("dark:active:bg-surface-raised");
    expect(authHtml).toContain("active:text-ink");
    expect(authHtml).toContain("active:underline");
  });

  it("adds pressed states to legal, event, and survey interactive controls", async () => {
    const policyHtml = await renderHtml(
      <ConsentPolicyLink purpose="messages" current={null} />
    );
    expect(policyHtml).toContain("active:text-link-hover");
    expect(policyHtml).toContain("active:decoration-3");

    const legalHtml = await renderHtml(
      <LegalSectionsText
        level="h2"
        sections={[
          {
            id: "links",
            title: "Links",
            blocks: [{ p: [{ link: "Privacy", href: "/privacy" }] }],
          },
        ]}
      />
    );
    expect(legalHtml).toContain("active:text-link-hover");
    expect(legalHtml).toContain("active:decoration-3");

    const event: PublicEvent = {
      id: "01938a00-0000-7000-8000-000000125001",
      slug: "online-talk",
      kind: "event",
      status: "published",
      title: "Online talk",
      summary: "Join from home.",
      description: "",
      startsAt: new Date("2026-06-15T04:30:00Z"),
      endsAt: new Date("2026-06-15T06:30:00Z"),
      venueName: null,
      address: null,
      city: null,
      pinCode: null,
      onlineUrl: "https://example.org/join",
      capacity: null,
      placesLeft: null,
      audience: "signed_in",
      waitlistEnabled: false,
      registrationWindow: {
        state: "open",
        opensAt: new Date("2026-06-01T04:30:00Z"),
        closesAt: new Date("2026-06-15T04:30:00Z"),
      },
    };
    const eventHtml = await renderHtml(<EventInfo event={event} detail />);
    expect(eventHtml).toContain("active:text-link-hover");
    expect(eventHtml).toContain("active:decoration-3");

    const surveyHtml = await renderHtml(
      <AnswerForm
        survey={{
          title: "Quick poll",
          questions: [{ text: "Favourite pet?", choices: ["Dog", "Cat"] }],
        }}
        action={async () => {}}
      />
    );
    expect(surveyHtml).toContain("active:border-border-strong");
    expect(surveyHtml).toContain("active:bg-surface-muted");
    expect(surveyHtml).toContain("dark:active:bg-surface-raised");
  });

  it("exports shared linkPressed and enforces active-state invariants across src/", () => {
    expect(linkPressed).toBe("active:text-link-hover active:decoration-3");
    expect(inlineLink).toContain(linkPressed);

    const srcDir = path.join(import.meta.dirname, "..");
    const files = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => f.split(path.sep).join("/"))
      .sort();

    const missingConstActive: string[] = [];
    const missingLinkTagActive: string[] = [];
    const iosUnsafeBgInk: string[] = [];
    const duplicateInlineLink: string[] = [];
    const redundantUtilities: string[] = [];
    const fadedLinkPress: string[] = [];

    const constLinkRe =
      /(?:export\s+)?const\s+\w*link\w*\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/gi;
    const linkTagClassRe =
      /<(?:SiteLink|InPageLink|Link|a)\b[^>]*\bclassName="([^"]*)"/g;
    const iosUnsafeRe = /active:(?:after:)?bg-ink\/[^\s"'`]+/g;
    const quotedClassRe = /"([^"\n]+)"/g;
    const classLiteralRe = /"([^"\n]*)"|`([^`]*)`/g;

    for (const rel of files) {
      const content = readFileSync(path.join(srcDir, rel), "utf8");

      for (const match of content.matchAll(iosUnsafeRe)) {
        iosUnsafeBgInk.push(`${rel}: ${match[0]}`);
      }

      // Fading a link while it is pressed cancels its pressed colour.
      for (const match of content.matchAll(classLiteralRe)) {
        const tokens = (match[1] ?? match[2] ?? "").split(/[\s"'{}]+/);
        for (const prefix of ["active:", "group-active:"]) {
          if (
            tokens.includes(`${prefix}text-link-hover`) &&
            tokens.some((token) => token.startsWith(`${prefix}opacity-`))
          ) {
            fadedLinkPress.push(`${rel}: ${prefix}opacity with link colour`);
          }
        }
      }

      if (rel !== "components/site/link-styles.ts") {
        if (content.includes(inlineLink)) {
          duplicateInlineLink.push(rel);
        }
      }

      if (!rel.endsWith(".tsx")) continue;

      for (const match of content.matchAll(constLinkRe)) {
        const value = match[1] ?? match[2] ?? match[3] ?? "";
        if (
          (value.includes("text-link") ||
            value.includes("hover:text-link-hover")) &&
          !value.includes("active:") &&
          !value.includes("inlineLink") &&
          !value.includes("linkPressed")
        ) {
          missingConstActive.push(`${rel}: ${value}`);
        }
      }

      for (const match of content.matchAll(linkTagClassRe)) {
        const value = match[1] ?? "";
        if (
          (value.includes("text-link") ||
            value.includes("hover:text-link-hover")) &&
          !value.includes("active:") &&
          !value.includes("group-active:")
        ) {
          missingLinkTagActive.push(`${rel}: ${value}`);
        }
      }

      for (const match of content.matchAll(quotedClassRe)) {
        const tokens = (match[1] ?? "").split(/\s+/);
        if (
          tokens.includes("min-h-11") &&
          tokens.includes("pointer-coarse:min-h-11")
        ) {
          redundantUtilities.push(`${rel}: redundant pointer-coarse:min-h-11`);
        }
        if (
          tokens.includes("underline") &&
          tokens.includes("active:underline")
        ) {
          redundantUtilities.push(`${rel}: redundant active:underline`);
        }
      }
    }

    expect(missingConstActive).toEqual([]);
    expect(missingLinkTagActive).toEqual([]);
    expect(iosUnsafeBgInk).toEqual([]);
    expect(duplicateInlineLink).toEqual([]);
    expect(redundantUtilities).toEqual([]);
    expect(fadedLinkPress).toEqual([]);
  });
});
