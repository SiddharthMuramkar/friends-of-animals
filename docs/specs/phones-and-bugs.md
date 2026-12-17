ultracode: Make friendsofanimals.dev excellent on phones, hunt down bugs, and open one draft PR. Use dynamic workflows and a lot of subagents: plan for 250 or more across the whole run. I have plenty of usage. Spend it on coverage and on agents checking each other's work, not on longer write-ups.

# Phones and bugs: spec

**Goal.** A parent or teacher on a cheap Android or an iPhone can do everything on this site with one thumb: no sideways scrolling, no missed taps, no hidden columns, no endless scrolling. Real bugs found on the way get fixed. The run ends with one draft PR that passes the full CI and is ready for me to merge.

**First step.** Save this whole prompt as `docs/specs/phones-and-bugs.md` on the new branch. Keep it current: task statuses, decisions, progress log. If you lose context, read that file, `git log --oneline -20` and `git worktree list`, then carry on from the first unfinished task.

**You have my OK to** push `feat/phones-and-bugs`, push screenshots to an orphan branch `assets/phones-and-bugs`, and open, label and edit that one draft PR. Nothing else remote.

**Don't wait for me.** Settle what you can yourself and write the decision in the spec. Stop only if the next step can't be undone. Bugs in off-limits areas (section 3) go in the spec, not in a question.

## 1. Where things stand

These results come from an audit of `main` at `87310c8f` on 17 December 2026: a local build with seed data, in Chromium. It covered 68 public pages at six screen sizes and 284 signed-in pages at two.

- The basics are done. PR #539 added 16px inputs, keyboard hints, 44px checkboxes, `mobile-layout.spec.ts` and `mobile-ergonomics.spec.ts`. Build on it, don't redo it.
- Keep what already works: no public page scrolls sideways at normal text size, public pages have zero axe violations in light and dark, the seven pages timed on throttled 4G had an LCP under 1.6 s, and layout shift is zero.
- Nobody has checked Safari. CI's only phone is a Pixel 7 in Chromium.
- False alarm: headless Chromium shows sharp text ghosting through the glass header. Real Chrome blurs it properly. Leave it.

## 2. Known problems

Verified leads. Reproduce each one before you fix it.

### Phones

**P1. Judging tables hide the numbers.** On a phone the table shows "Criterion" and a sliver of the next column. Weight and score range are off-screen with no hint. Where: `min-w-xl` in `src/components/judging/rubric-criteria-table.tsx`. Competition pages also print the same table once per discipline even when the rubrics are identical. Done when: below `sm`, every criterion shows all its values without sideways scrolling, and identical rubrics appear once.

**P2. The age table cuts off teenagers and adults.** At 390px it shows ages 5 to 8 and 9 to 12 and looks complete. Ages 13 to 17 and 18 to 99 are off-screen. Where: the categories table in `src/components/competitions/competition-detail.tsx`. Done when: every age group is visible at 320px.

**P3. The open competition is buried.** On `/competitions`, under "Open and coming up", the only open competition is 10th of 13 and starts 11.4 screens down, below six in progress, two finished and one cancelled. Where: `listPublishedCompetitions` in `src/server/modules/competitions/read-model.ts` sorts by opening date. Done when: open ones come first (closing soonest at the top), then upcoming, then in progress, with finished and cancelled folded away at the end, and the first open card starts within 3 screens.

**P4. Pages are far too long.** In screens at 390×844 with seed data. (The live home page is 15,364px tall at 360px wide, about 21 screens.)

| Page                                    | Now  | Target |
| --------------------------------------- | ---- | ------ |
| `/`                                     | 24.8 | 14     |
| `/awareness`                            | 20.7 | 14     |
| `/competitions`                         | 20.5 | 12     |
| `/competitions/neighbours-on-my-street` | 16.2 | 11     |
| `/about`                                | 16.0 | 11     |
| `/admin/settings`                       | 54.5 | 10     |
| `/admin/templates`                      | 45.4 | 8      |
| `/admin/audit`                          | 39.8 | 10     |
| `/admin/privacy`                        | 34.1 | 12     |

Ways that suit this design: two-column tiles for the home quick links, compact cards with the picture beside the text, snap-scrolling rows for sets of similar cards (with the next card peeking in), only the chosen path's steps in `two-doors.tsx`, `<details>` for secondary text, and search, grouping or paging for admin lists. If a target would mean cutting content, miss it and say so.

**P5. Buttons feel dead.** Of 13 controls tested, 10 don't change at all when pressed, including every main button, "Continue to payment" and "Email me a code". Tailwind only applies `hover:` on devices that hover, and its reset makes the tap highlight transparent. Where: `src/components/site/button-styles.ts`, plus cards, links and chips. Done when: everything tappable has a clear `:active` state in both themes.

**P6. Five admin pages scroll sideways.**

- `/admin/blog` (429px wide on a 390px screen) and `/admin/cms` (380 on 320): `sr-only` text inside a wide table escapes the scroll frame. Adding `relative` to the `<section>` in `src/components/site/table-scroller.tsx` fixes both (tested).
- `/admin/templates` (465 on 390): long template keys stretch the grid.
- `/admin/templates/breach.authority_notice` (343 on 320): variable chips don't wrap.
- `/admin/certificates` (341 on 320): the competition `<select>` won't shrink.

**P7. Large text breaks pages.** With text at 200% on a 360px screen, these scroll sideways: `/contact`, `/donate`, `/safeguarding/report`, the 404 page, `/participant/registrations/*/receipt`, `/judge/rounds/*`, `/dashboard`, `/dashboard/certificates`, `/dashboard/volunteer/tasks`, `/dashboard/volunteer/hours` and `/admin/blog`. Most admin pages weren't tested at this size. The signed-in header also grows to 241px of a 740px screen and stays stuck there.

**P8. Small tap targets.** Done when they reach 44×44 on touch screens.

- Footer links are 36px high, 25 per page (`min-h-9` in `site-footer.tsx`; #539 skipped them).
- Article contents links are 32px. `blog/[slug]/page.tsx` lacks the `pointer-coarse:min-h-11` that `legal-document.tsx` has.
- Text links such as "Back to clubs" and "View objective reports" are 26px high. Entry numbers on `/admin/ledger` are 7 to 21px wide.
- The street-scene rings on `/awareness` are 24px, and the closest two are 36px apart at 360px, so 44px rings would overlap. Give phones a second way in, such as name chips under the picture. That also fixes the names, which never show on touch.

**P9. Landscape.** The sticky header takes 73px of a 390px-high screen. Done when: on short screens it shrinks or scrolls away, and `--header-height` still matches.

**P10. Notches.** The media viewer uses `env(safe-area-inset-*)`, but the viewport has no `viewport-fit=cover`, so on iPhones those values stay 0. Either handle safe areas everywhere (header, drawers, dialogs, sticky bars, full-width bands) or leave `cover` off and remove the dead code. No half measures.

**P11. Keep the main action in reach.** On a competition page, show a slim sticky bar with the page's main button once the top one scrolls away. Phones only, this page type only, in its own commit so I can drop it.

**P12. Small visual faults.** Callout titles that wrap leave a dangling "·" (`callout.tsx`). The "All settings" heading touches the card above it on `/admin/settings`. On `/judge/rounds/*`, entry links sit out of line with the text in their cards.

### Bugs

**B1. Competition pages state the wrong judging weights.** The "What judges look for" bars always show 30/25/25/20 from `src/content/judging.ts`. On `/competitions/kinder-skies` the real drawing rubric is 40/25/20/15. On a phone the real weights are off-screen (P1), so only the wrong ones show. Where: `<JudgingPath />` in `competition-detail.tsx`.

**B2. Competition cards never show the fee.** `fromPublic` in `src/components/competitions/model.ts` uses fixed placeholders, so every card on `/` and `/competitions` says "To be confirmed", including a ₹100 competition and a free one. In production the placeholder renders nothing, so the card shows "Fee" with a blank beside it.

**B3. Cards give the wrong date line.** Competitions with results out say "Judging is under way". A cancelled one says "Registration closes 26 January 2027". Where: `src/components/showcase/competition-card.tsx`.

**B4. Schools aren't told a competition is cancelled.** A registered school sees "Registration closed 26 January 2027", a date still to come. Where: `src/app/(workspace)/institution/competitions/page.tsx` knows only open, not open yet and closed.

**B5. Full events look open.** They say "Registration is open", "0 places left" and "If places fill, new registrations join the waitlist." Where: `src/components/events/event-info.tsx`.

**B6. 120 of 125 message templates have no readable name.** `/admin/templates` shows "adoption.application_adopted" and "Sent when adoption.application_adopted". Where: `messages/en-IN/adminTemplates.json`.

The pattern behind most of these: the screen ignores a state or value the server already has. Hunt for more of that.

## 3. Rules

**Look and feel**

- Clean, minimal, simple and fun, and easy to find your way around. No redesign, no new fonts, no bottom tab bar, no separate mobile site.
- From 1024px up, pages look the same as before except where a bug fix changes them.
- Shorten pages by folding, compacting and merging repeats. Never delete content.
- Never disable pinch zoom.

**Code**

- JavaScript is nearly maxed out. `pnpm check:build` fails any public page over 170.0 kB gzipped, and that check is part of the production build. Room left: `/awareness` 0.9 kB, `/donate` 1.7, `/sign-in` and `/sign-up` about 2.8, blog posts 3.5. Anything added to the shared header, footer or layout lands on all of them. Use CSS, server components and native elements first.
- No new packages. The lockfile doesn't change.
- Support starts at iOS 16.0 and Chrome 111. Newer CSS is fine only if the page still works without it.
- No service worker. Signed-in pages hold children's data, which must never sit in a cache.
- Every user-facing string goes through next-intl in `messages/en-IN/`.
- CI rejects tests containing `.skip(`, `.only(`, `.todo(`, `fixme`, `test.fail(`, `retry:`, `retries:`, `disableRules`, `.exclude(`, `withTags` or `vi.mock("@/`. For browser-specific tests, use `testMatch` and `testIgnore` on the project.
- Don't loosen existing assertions. If one describes behaviour you're changing on purpose, update it and list it in the PR.
- `next dev` writes a block into `AGENTS.md`. Don't commit it.

**Safety**

- Never merge, push to `main` or run a deploy. `main` goes live by itself.
- Work locally with seed data. Don't touch Vercel, Neon, WorkOS, Razorpay, Resend, MSG91, R2 or Sentry, and don't read or commit secrets.
- The local copy has seeded super-admin logins, and `pnpm start` and `pnpm dev` listen on every network interface by default. Always pass `-H 127.0.0.1`, and publish Postgres on 127.0.0.1 only.
- **Off limits without me:** logic changes in payments, refunds, the ledger, consent, guardian checks, sign-in, privacy and erasure, or safeguarding, and anything that needs a migration. You can fix how those screens look and behave on a phone. If you find a logic bug there, put the reproduction and a proposed patch in the spec and leave the code alone.

## 4. The machine

Check `nproc`, `free -g` and free disk first, then set how many agents run at once. Measured on 2 cores and 8 GB: a cold type check peaks around 5 GB, `next build` ran out of memory, `next dev` grows from 0.8 to 4 GB after seven pages, and `next start` needs 0.3 GB.

- Run every heavy command (`build`, `typecheck`, `lint`, `check`, the full `test`, `test:e2e`) through one lock: `flock /tmp/heavy.lock <command>` on Linux, `lockf -k` on macOS.
- Auditors share one production server. Fixers can run `next dev` on their own port, at most (free GB − 6) ÷ 4 of them at once.
- One browser per core at most. Agents that only read code or pictures can run wide.

## 5. Set up

Node 26 and the pnpm version in `package.json`. Postgres 18, as in CI (16 fails on the migrations). `gh` signed in. If anything is missing, list all of it in one message and stop.

```bash
docker run -d --name foa-pg -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=foa -e POSTGRES_PASSWORD=foa -e POSTGRES_DB=foa postgres:18.7-trixie
export APP_ENV=local APP_URL=http://localhost:3000
export DATABASE_URL=postgres://foa:foa@127.0.0.1:5432/foa
export DIRECT_URL=postgres://foa:foa@127.0.0.1:5432/foa
export CAPTURE_MAILBOX_TOKEN=$(openssl rand -hex 32)
pnpm install --frozen-lockfile && pnpm db:migrate && pnpm db:seed
flock /tmp/heavy.lock pnpm build && pnpm check:build
pnpm exec playwright install --with-deps chromium webkit
pnpm start -H 127.0.0.1
```

Sign-in: `tests/e2e/support/sign-in.ts` shows the email-code flow, and staff also need a code from the secret in `src/server/seed/second-factor.ts`. Each staff code works once, so sign in each role once, save the `storageState` files outside the repo and share them between agents. Accounts, all `@example.test`: `member3` (no role), `guardian1`, `teen1`, `institution-admin`, `scoring-judge-mobile`, `volunteer1`, `directory-representative`, `member1` (content manager, coordinator and judge), `ledger-finance`, `super-admin`.

## 6. How to run it

Keep the lead session in the primary checkout on `main` and follow `AGENTS.md` for worktrees. Run each phase as its own workflow, so one failure costs one phase.

**Phase 0. Baseline.** Create the branch and worktree, save the spec, run the full checks once, and record what already fails on `main`.

**Phase 1. Look at everything. Read-only.**

1. _Capture once, look many times._ Write one Playwright script that visits every route in `src/app` (246 `page.tsx` files; fill the dynamic ones from the seeded database) as every role that can open it.
   - Chromium: 320×568, 360×740, 390×844, 430×932, 844×390 and 768×1024, plus 390 in dark and 360 with 200% text (the way `enlargeText` does it in `mobile-layout.spec.ts`).
   - WebKit with iPhone settings: 390×844 and 844×390.
   - Save screenshots in screen-high slices, because full-page capture fails on the tallest admin pages. Record page width against screen width, elements past the right edge, table columns out of view, tap targets under 44px, page height, console errors, failed requests and axe results.
2. _About 60 viewers_, around six routes each. They look at the pictures, not just the numbers: the cut-off age table doesn't register as page overflow, and only eyes catch it. Cover empty, error, loading and validation states, 60-character names and Hindi text too.
3. _12 journey testers_, touch only, in WebKit at iPhone size, each finishing a real task: enter a competition as an adult; add a child and give consent; register a school; enrol and import students; upload entries; score an entry with pinch zoom; donate once; apply to adopt; find nearby animal help by PIN code; report a safeguarding concern and use Quick exit; verify a certificate; clear an admin queue. Count taps, screens scrolled and dead ends. They change data, so run them after the capture and give each its own accounts.
4. _10 specialists_, one each: press and hover-only behaviour; forms and the on-screen keyboard; sticky elements, anchors and Back; dialogs, drawers and scroll lock; safe areas and landscape; tables; images and data use; motion; slow or dropped network and double taps on submit; screen-reader order on the phone layout.
5. _About 55 bug hunters_: one per folder in `src/server/modules` (49), the rest on API routes, `src/proxy.ts`, the workers and the CMS. Look for wrong results, not style: cancelled, withdrawn, expired and full states; zero, one and many; IST dates; money in paise; permission gaps; races and double submits; stale caches; copy that contradicts the data.

Each finding needs: route, role, screen size, browser, steps, what happens, what should happen, the cause as file and line, severity, and a screenshot or failing check.

**Phase 2. Try to kill every finding.** Merge duplicates by root cause. Give each survivor to a fresh agent that sees only the claim and tries to disprove it from scratch. Only reproduced findings become tasks. Keep the rejects, with reasons. Repeat phases 1 and 2 wherever findings turned up, until two rounds in a row bring nothing above minor.

**Phase 3. Plan.** Give every task an ID, the files it owns and a "done when". One foundation lane owns the shared files (`globals.css`, `button-styles.ts`, `table-scroller.tsx`, `section.tsx`, header, footer, message files) and lands first. For P1 to P4, get three proposals each and have a fourth agent pick the calmest one that fits the current design.

**Phase 4. Fix.** One agent per task, in its own worktree, branched from `feat/phones-and-bugs` (subagent worktrees start from `main` by default). Failing test first, then the smallest fix, then before and after shots at 320, 390, 844×390 and 1280. A different agent reviews the diff against section 3. Merge one task at a time, one commit each, starting with its ID. After three real attempts, mark it BLOCKED with what you tried and move on.

**Phase 5. Stop it coming back.**

- Add `tests/e2e/phone-*.spec.ts`: every public route and one page per role fits at 320, 390 and 844×390 and at 200% text; tap targets; pressed states; no table column out of view without a cue.
- Cover each B bug at the lowest level that catches it, Vitest before Playwright.
- Add an `iphone` WebKit project that runs only the phone specs, and one extra entry in CI's E2E matrix that installs WebKit. That's the only CI change allowed.

**Phase 6. Final check.** Run the whole capture again on the finished branch and compare it with the baseline. Then 10 fresh reviewers on the full diff, one each: correctness, phone layout, desktop regressions, accessibility, privacy and permissions, caching, JavaScript size, test quality, wording, and "is this still clean and minimal?" Fix or disprove every point, and repeat until a round comes back clean. Finish with `pnpm check`, `pnpm build && pnpm check:build`, all E2E projects, and `pnpm test:pg` if server code changed.

## 7. Done means

- No page scrolls sideways at 320 to 430px portrait or 844×390, at 100% and 200% text, for any role, in Chromium and WebKit.
- Every control is at least 44×44 on touch, except links inside sentences, and reacts when pressed.
- No table hides a column without an obvious cue.
- Page-length targets are met, or each miss is explained.
- Zero axe violations, zero layout shift, LCP no worse than the baseline, and every public page under 170.0 kB.
- Every desktop difference at 1280 and 1440 is intended and listed.
- Every P and B item is DONE, or BLOCKED with a reason.

## 8. The PR

Push the branch and open a draft PR to `main`. Then add the `full-ci` label: without it CI skips every E2E test and the gate still goes green. Fix until it passes for real.

The body, in plain words:

- What gets better for someone on a phone, in five bullets.
- Before and after pictures of the ten worst pages, linked from `assets/phones-and-bugs` so they stay out of the diff.
- A table of tasks: ID, commit, status.
- The page-length table, before and after.
- Bugs found but not fixed, with the reason and the proposed patch.
- A 10-minute check for a real iPhone and a real Android: keyboard over forms, notch and home bar, the browser toolbar collapsing, swipe back, camera upload. Previews are switched off and must stay off, so include the exact commands to open the branch on my own phone over a private tunnel such as Tailscale, never a public port.

Leave it as a draft. Don't merge.

## 9. Final message to me

Under 200 words: the PR link, what got better, what's blocked and why, and what I need to decide or check.

---

# Run state

Everything above this line is the owner's prompt, kept as given. Everything below is kept current by the lead session.

**Next step:** finish the Phase 0 checks (unit tests, E2E, `test:pg`), and run Phase 1: the bug hunt is under way, then the capture, the viewers, the specialists and the journeys.

## Phases

| Phase                        | Status                                                                  |
| ---------------------------- | ----------------------------------------------------------------------- |
| 0. Baseline                  | IN PROGRESS: setup, build and static checks pass; tests still to finish |
| 1. Look at everything        | IN PROGRESS: 57 bug hunters started                                     |
| 2. Try to kill every finding | TODO                                                                    |
| 3. Plan                      | TODO                                                                    |
| 4. Fix                       | TODO                                                                    |
| 5. Stop it coming back       | TODO                                                                    |
| 6. Final check               | TODO                                                                    |

## Baseline on `main` at `87310c8f`

| Check                               | Result                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| CI on `main`                        | Green, including all 10 E2E jobs                                                      |
| `pnpm build`                        | Passes: 5 min, peak 7.5 GB of memory and 2.1 GB of swap                               |
| `pnpm check:build`                  | Passes. Largest pages: `/awareness` 169.1 kB, `/donate` 168.3 kB, `/sign-up` 167.2 kB |
| `format:check`, `lint`, `typecheck` | Pass                                                                                  |
| `pnpm test`                         | Running                                                                               |
| `pnpm test:e2e`, `pnpm test:pg`     | To do                                                                                 |

## Tasks

| ID  | Status | Reproduced on the baseline?                                                                                           |
| --- | ------ | --------------------------------------------------------------------------------------------------------------------- |
| P1  | TODO   | Yes. At 320 to 430px, "Weight" and "Score range" are off-screen in every rubric table                                 |
| P2  | TODO   | Yes. At 320px, two of five age columns are off-screen and a third is cut                                              |
| P3  | TODO   | Yes. The only open competition is 10th of 13                                                                          |
| P4  | TODO   | Yes, for the five public pages: 24.8, 20.7, 20.8, 16.1 and 15.8 screens. Admin pages not measured yet                 |
| P5  | TODO   | Not yet                                                                                                               |
| P6  | TODO   | Not yet                                                                                                               |
| P7  | TODO   | Yes, for the four public pages. `/competitions/*/results` breaks too, and the signed-out header grows to 333 of 740px |
| P8  | TODO   | Yes. Footer links are 36px high, 25 per page. Other links not checked yet                                             |
| P9  | TODO   | Yes. 73 of 390px                                                                                                      |
| P10 | TODO   | Yes. Only the media viewer uses safe areas, and no page sets `viewport-fit`                                           |
| P11 | TODO   | Nothing to reproduce                                                                                                  |
| P12 | TODO   | Yes, for callouts. The other two not checked yet                                                                      |
| B1  | TODO   | Yes. Kinder Skies shows 30/25/25/20 above a drawing rubric of 40/25/20/15                                             |
| B2  | TODO   | Yes. Every card says "To be confirmed"                                                                                |
| B3  | TODO   | Yes, both lines                                                                                                       |
| B4  | TODO   | Yes. Wings at Dusk says "Registration closed 26 January 2027"                                                         |
| B5  | TODO   | Yes, for a full event whose registration is still open                                                                |
| B6  | TODO   | Yes                                                                                                                   |

Findings from phase 2 are added here with their own IDs.

## Decisions

- **D1. Exploitable bugs stay out of public files.** The repo is public, so this file and the PR are too. If an off-limits bug (section 3) could be used against someone, this file gets one neutral line, and the reproduction and patch go in a local file outside the repo for the owner. Other off-limits bugs are written up here as asked.
- **D2. The primary checkout stays on `main`, untouched.** The lead session was started in the `phone` worktree, so it runs worktree commands with `git -C <primary checkout>` and works in `.claude/worktrees/feat-phones-and-bugs`.
- **D3. Run it on this machine.** Docker, Postgres 18 and memory were missing at first, so the run stopped and asked. The owner said to go ahead here. Added: Docker, Postgres 18.7 in a container on 127.0.0.1 only, and an 8 GB swap file.
- **D4. Fixers test against full builds.** Section 4's formula allows no `next dev` server at this size.
- **D5. Isolated copies of the app.** Auditors share one copy. Each journey tester and each E2E run gets its own, with its own database and files, started from the same data. A local sign-in only works on the copy that made it, so each copy signs in its own accounts.
- **D6. Run files stay outside the repo.** Sign-in files, captures, findings and private notes live in a private folder that is never committed.
- **D7. Viewers start on the Chromium pictures.** The iPhone (WebKit) pictures get their own pass once they exist, aimed at pages that WebKit lays out differently.

## Progress log

- 17 December 2026: created `feat/phones-and-bugs` from `main` at `87310c8f`, saved this spec, checked the machine, and stopped because Docker, Postgres 18 and memory were missing.
- 17 December 2026: the owner chose this machine. Set it up, built the baseline, signed in all 46 seeded accounts, and started the bug hunt. Nothing has been pushed.
- 17 December 2026: the lead session reproduced B1 to B6 and most phone leads. New lead: public pages with an id in their address shift while loading (0.2 to 0.6), because a short placeholder is swapped for the full page. The audit's "zero" came from seven pages.
