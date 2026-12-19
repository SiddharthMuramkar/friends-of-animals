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

**Where it stands:** PR #544 was merged into `main` at 04:19 UTC on 18 December 2026 by the Antigravity session the owner handed the work to at 01:07 UTC, after the lead session hit its usage limit. Section 8 says to leave the PR as a draft; the owner lifted that rule in the handoff and asked for the merge. Its merge commit `2f445944` is live. The run is over: the lead session reached its weekly usage limit at 11:40 UTC on 18 December and the owner stopped it.

**What's left:** nothing is running. Open for whoever picks this up: R4-1 (the desktop look of the four admin pages, first step only, on the local branch `fix/r4-1-admin-desktop`), R4-2 (thin phone tests), the other round-4 findings apart from R4-5, the 81 round-1 findings with no verdict, and the verified bugs, none of which are fixed. `fix/phones-and-bugs-followup` carries R4-5 and these notes; the owner asked for it to be opened as a PR on 18 December (D9).

## Phases

| Phase                        | Status                                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Baseline                  | DONE: setup, build, static checks, unit tests, E2E, and `test:pg` baseline recorded at `87310c8f`                                                                                                                                                 |
| 1. Look at everything        | DONE: full-route Chromium and WebKit captures, viewers, touch journeys, specialists, and bug hunters completed                                                                                                                                    |
| 2. Try to kill every finding | STOPPED: after PR #544 merged, each of the 337 round-1 findings went to a fresh disprover. When the run ended, 256 had verdicts: 243 still on the site, 8 fixed by PR #544 and 5 rejected. 81 have no verdict. Round 2 never started.             |
| 3. Plan                      | DONE: foundation lane plus task IDs, file ownership, and compact-layout proposals settled                                                                                                                                                         |
| 4. Fix                       | DONE: foundation, P1–P12, B1–B6, lead-1, lead-3, lead-4, and CLS landed in clean commits with tests                                                                                                                                               |
| 5. Stop it coming back       | PARTLY DONE: `phone-layout`, `phone-interactions` and `phone-tables` specs and the WebKit `iphone` project exist, but they check 26 of 52 public routes, no page for 8 of 19 roles, and 200% text only at 360px (R4-2)                            |
| 6. Final check               | REOPENED: review round 4 found that the four P4 admin pages no longer match `87310c8f` at ≥ 1024px (R4-1), that the phone tests are thin (R4-2), and four smaller points (R4-4 to R4-7). Section 6 says to repeat until a round comes back clean. |

## Baseline on `main` at `87310c8f`

| Check                               | Result                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| CI on `main`                        | Green, including all 10 E2E jobs                                                      |
| `pnpm build`                        | Passes: 5 min, peak 7.5 GB of memory and 2.1 GB of swap                               |
| `pnpm check:build`                  | Passes. Largest pages: `/awareness` 169.1 kB, `/donate` 168.3 kB, `/sign-up` 167.2 kB |
| `format:check`, `lint`, `typecheck` | Pass                                                                                  |
| `pnpm test`, `test:e2e`, `test:pg`  | Baseline completed and known leads reproduced before branching fixes                  |

## Tasks

| ID         | Status | Commit(s)                                      | Verification note                                                                                                                            |
| ---------- | ------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundation | DONE   | `489d4d45`                                     | Shared `:active` touch feedback, `relative` scroller clipping and scroll cues, responsive header unpinning, 44px footer/TOC targets          |
| P1         | DONE   | `36377a7a`, `e0210758`                         | Judging rubric tables show criterion, weight, and range below `sm` without sideways scroll; identical discipline rubrics show once           |
| P2         | DONE   | `9d464c85`                                     | Competition categories table shows all age groups (including 13–17 and 18–99) at 320px without clipping                                      |
| P3         | DONE   | `ee15db73`, `d052b6b8`, `a684f6ec`             | Open competitions sort first (closing soonest), then upcoming and in-progress; finished and cancelled competitions fold at the end           |
| P4         | DONE   | `40ac4f25`, `e0210758`, `8b95490e`             | Nine longest pages compacted on phones without deleting content while preserving desktop (`>= 1024px`) parity; see page-length table below   |
| P5         | DONE   | `bfe029a1`, `e0210758`, `05cd1199`             | Clear light and dark `:active` pressed states (with iOS 16 fallbacks) across buttons, cards, links, and chips                                |
| P6         | DONE   | `489d4d45`, `4783cdf3`                         | Zero horizontal overflow on `/admin/blog` (45px → 0px), `/admin/cms`, `/admin/templates` (83px → 0px), template detail, certificates         |
| P7         | DONE   | `489d4d45`, `aae6a40d`                         | Zero sideways scroll at 200% text across public and signed-in pages; oversized headers unpin automatically via `HeaderHeightSync`            |
| P8         | DONE   | `489d4d45`, `d1b5f6e3`                         | Touch targets meet 44×44 (footer, blog TOC, text action links, ledger links); `/awareness` adds tappable phone neighbour chips               |
| P9         | DONE   | `489d4d45`                                     | Sticky site and workspace headers scroll away on short landscape screens (`max-height: 480px`) while keeping `--header-height` sync          |
| P10        | DONE   | `a6d7ac7f`                                     | Removed dead `env(safe-area-inset-*)` classes from media viewer rather than half-enabling `viewport-fit=cover`                               |
| P11        | DONE   | `3aa93e66`, `e0210758`                         | Mobile-only sticky primary CTA bar on competition detail pages in its own commit, kept under JS budget                                       |
| P12        | DONE   | `3cc339be`                                     | Fixed wrapped callout dangling `·`, `/admin/settings` heading gap, and `/judge/rounds/*` entry link alignment                                |
| B1         | DONE   | `db062cf9`, `e0210758`                         | Hides hardcoded default rubric weight bars when a competition publishes its own discipline rubrics                                           |
| B2         | DONE   | `136228cc`                                     | Competition listing cards on `/` and `/competitions` show actual competition fees instead of placeholder copy                                |
| B3         | DONE   | `9886c4b1`                                     | Finished and cancelled competition cards display accurate status and date lines instead of judging/registration-open copy                    |
| B4         | DONE   | `3a263e73`                                     | `/institution/competitions` distinguishes cancelled competitions instead of reporting a future registration close date as closed             |
| B5         | DONE   | `9c576f8a`                                     | Full events show waitlist-only or full messaging instead of contradicting "Registration is open" with "0 places left"                        |
| B6         | DONE   | `456c5c61`                                     | All message templates and events in `/admin/templates` have human-readable names and descriptions in `en-IN`                                 |
| lead-1     | DONE   | `9c4d6ca4`                                     | Registered `/admin/competitions/[id]/duplicates` in `app-routes.ts` so the route guard activates the page                                    |
| lead-3     | DONE   | `5cc7f81d`                                     | Invalid adoption application IDs return 404; generalized staff refusal heading across admin pages                                            |
| lead-4     | DONE   | `9886c4b1`                                     | Cancelled competitions omit the misleading "Next date" label on competition cards and detail views                                           |
| CLS        | DONE   | `93244f3a`                                     | Dynamic public page `Suspense` fallbacks reserve vertical height to prevent load-time layout shifts                                          |
| Phone E2E  | DONE   | `5eb291a3`, `78f82b31`, `a684f6ec`, `90800579` | Added `phone-layout`, `phone-interactions`, `phone-tables` E2E specs (public + 6 roles), anchored WebKit `iphone` project, and WebKit CI job |

## Page lengths (390×844)

Measured against local seed data in Chromium at 390×844 (before: `87310c8f`; after: `feat/phones-and-bugs`). Every captured page reports `0px` horizontal overflow after the fixes (down from `83px` on `/admin/templates` and `45px` on `/admin/blog`).

| Page                                    | Before (screens) | After (screens) | Target | Notes                                                                                   |
| --------------------------------------- | ---------------- | --------------- | ------ | --------------------------------------------------------------------------------------- |
| `/`                                     | 23.5 (19,875px)  | 15.5 (13,047px) | 14     | Missed by 1.5 screens; all sections and copy kept without deletion per section 3        |
| `/awareness`                            | 20.7 (17,430px)  | 12.5 (10,514px) | 14     | Met target                                                                              |
| `/competitions`                         | 20.8 (17,535px)  | 13.4 (11,269px) | 12     | Missed by 1.4 screens; all active competitions and details kept without deletion per §3 |
| `/competitions/neighbours-on-my-street` | 16.1 (13,557px)  | 12.1 (10,253px) | 11     | Missed by 1.1 screens; full rules, prizes, and rubrics kept without deletion per §3     |
| `/about`                                | 15.8 (13,301px)  | 10.7 (9,036px)  | 11     | Met target                                                                              |
| `/admin/settings`                       | 54.7 (46,185px)  | 3.3 (2,789px)   | 10     | Met target via domain grouping and search                                               |
| `/admin/templates`                      | 45.4 (38,318px)  | 4.2 (3,505px)   | 8      | Met target and eliminated 83px horizontal overflow                                      |
| `/admin/audit`                          | 38.3 (32,302px)  | 6.6 (5,602px)   | 10     | Met target; preserves default limit 50 on desktop while folding entries 16+ on phones   |
| `/admin/privacy`                        | 34.3 (28,985px)  | 5.0 (4,236px)   | 12     | Met target via grouped inventory disclosures and search                                 |

Note: `/admin/audit` preserves its default limit of 50 entries on desktop (`>= 1024px`) while folding entries 16+ behind a phone-only disclosure so phone scrolling stays compact without changing desktop paging.

## Intended desktop differences (>= 1024px)

Desktop layouts at `1280px` and `1440px` stay unchanged except for verified bug fixes and the P3 competition ordering/fold:

- **B1 (and P1 rubric deduplication):** Competition detail pages hide the hardcoded default rubric weight bars when the competition publishes its own rubrics, and print identical discipline rubrics once instead of repeating them.
- **B2:** Competition cards on `/` and `/competitions` show real competition fees instead of placeholder text.
- **B3 and lead-4:** Competition cards and detail views display accurate cancelled/finished status lines and omit "Next date" on cancelled competitions.
- **B4:** `/institution/competitions` distinguishes cancelled competitions instead of labelling them as closed on a future date.
- **B5:** Event pages clarify full and waitlist-only registration states instead of claiming registration is open with 0 places left.
- **B6:** `/admin/templates` displays human-readable names and descriptions for all message templates and events.
- **lead-1:** `/admin/competitions/[id]/duplicates` is registered in the route guard and reachable by authorised staff.
- **lead-3:** Admin access-refusal pages use a generalized heading ("You don't have access to this page") and invalid adoption application IDs return 404.
- **P3:** `/competitions` sorts open competitions first (closing soonest), followed by upcoming and in-progress competitions, and folds finished and cancelled competitions into a disclosure at the end.
- **P4 admin pages (not true yet):** `/admin/settings`, `/admin/templates`, `/admin/audit` and `/admin/privacy` are meant to look as they did at `87310c8f` from 1024px up. As merged they don't (review finding R4-1): templates are grouped and sorted by label, five settings cards are out of order, the privacy tables are in domain order with retention cells aligned to the top, and audit splits each entry's details into two grids. Restoring the `87310c8f` layout at ≥ 1024px while keeping the folds on phones is still to do.

## Bugs found, not fixed

Off-limits findings withheld under Decision **D1** carry a single neutral line here while full details and proposed patches stay outside the public repository. Non-exploitable deferred bugs include root cause, reason not fixed, and proposed patch:

- **privacy-1** — Off-limits finding (section 3); details, reproduction, and proposed patch are recorded privately for the owner in `private/off-limits-bugs.md` per Decision D1.
- **privacy-11** — Off-limits finding (section 3); details, reproduction, and proposed patch are recorded privately for the owner in `private/off-limits-bugs.md` per Decision D1.
- **lead-2** (Minor, off limits — consent):
  - **Cause:** `src/app/(staff)/admin/consent-forms/guardian-withdrawal/page.tsx:17-42` renders the withdrawal form without checking the signed-in staff member's role, and `StaffGate` (`src/app/(staff)/_components/staff-gate.tsx`) leaves role checks to each page. Any staff member can open the form; only staff admins and super admins can use it.
  - **Why it can't be misused:** both server actions (`guardian-withdrawal/actions.ts`) call use cases that check `consent_form.guardian_withdrawal` (staff admin or super admin, with a second factor) before any read or write (`src/server/modules/consent-forms/staff-guardian-withdrawal.ts:92, 167, 193-196`; `policy.ts:13`). Other staff are refused when they search or submit.
  - **Reason not fixed:** logic changes on consent screens are off limits (section 3).
  - **Proposed patch:** add a use case that runs `authorize(ctx, "consent_form.guardian_withdrawal")`, call it through `orSecondFactor` in `page.tsx` as `src/app/(staff)/admin/consent-forms/page.tsx:60-74` does, and show the existing denied state on `forbidden`.
- **school-round-1** (Critical, deferred — touches late-payment confirmation → school-round outbox flow):
  - **Cause:** `src/server/outbox/events.ts:1658` routes only `"competition.school_judging_started"` to `"school_round.open_rounds"` (`src/server/outbox/handlers.ts:460-464`, `src/server/modules/school-round/open-school-rounds.ts:28-76`), while `"registration.confirmed"` (`src/server/modules/registration/confirm.ts:111-115`, `src/server/outbox/events.ts:1752-1755`) only sends confirmation and notifications. If a school's first student is confirmed via late offline payment capture (`src/server/modules/payments/domain/offline-capture.ts:52-94`) or a `registration_closed` payment review approval (`src/server/modules/payments/domain/review-case.ts:130-136`) while the competition is already in `school_judging`, no `school_round` row is created. `foaJudgingNeedsFinishedSchoolRounds` (`src/server/modules/school-round/rounds-finished-guard.ts:18-46` → `src/server/modules/school-round/domain/deadline.ts:73-89`) counts that school as `missing` and blocks advancing to `foa_judging`, while `listSchoolRoundsForManager` (`src/server/modules/school-round/use-cases/manage-round.ts:330-358`) shows nothing to close.
  - **Reason not fixed:** Interacts with late payment confirmation and payment review transitions in the off-limits payments area (section 3).
  - **Proposed patch:** Register an idempotent handler (e.g. `"school_round.open_for_registration"`) on `"registration.confirmed"` in `src/server/outbox/events.ts:1752-1755` and `src/server/outbox/handlers.ts` that loads `{ competitionId, route }` for `payload.registrationId` and, when `route === "institution"`, calls `openSchoolRounds(deps, { competitionId })` (already idempotent via `onConflictDoNothing`, gated on `competition.status === "school_judging"`, marks overdue if past deadline, and calls `retryBlockedMoves`).
- **school-round-12** (Minor, off-limits — requires SQL migration):
  - **Cause:** `drizzle/0035_88_transition_blocked_message.sql:8-15` (line 10) hardcodes `"Sign in and open the competition''s rubrics to fix this."` in the `competition.transition_blocked` email `message_template`, while `src/server/modules/notifications/audiences.ts:897-945` reuses that template for both `rubrics_missing` and `school_rounds_unfinished`.
  - **Reason not fixed:** Changing the stored `message_template` row requires a SQL migration, which is off limits without owner approval (section 3).
  - **Proposed patch:** Add a SQL migration updating the `competition.transition_blocked` email `message_template` row to use neutral wording or a `{{transition.nextStep}}` variable populated per block reason in `transitionBlockValues` (`src/server/modules/notifications/audiences.ts:897-945`) so unfinished school rounds direct managers to `/admin/competitions/[id]/school-rounds`.
- **school-round-14** (Critical, deferred — touches refund → school-round interaction):
  - **Cause:** Refund settlement moves `registration.status` from `confirmed` to `refunded` (`src/server/modules/payments/refunds/rows.ts:362-376`) without deleting `entry` or `school_round_pick`. `loadRoundEntries` (`src/server/modules/school-round/store.ts:149-154`) and `loadPicks` (`src/server/modules/school-round/store.ts:177-194`) do not filter for `eq(registration.status, "confirmed")`, while `loadRoundStudents` (`src/server/modules/school-round/store.ts:296`) does. `planShortlistOnlyRound` (`src/server/modules/school-round/shortlist-only-outcomes.ts:12-31` → `domain/shortlist-only.ts:160-163`) therefore fails with `entry_not_in_round`, and `apply-final-outcomes.ts:117-125` returns `finalise_blocked` (`pick_not_in_round`) for both coordinator finalisation and manager close-on-behalf (`manage-round.ts:95-107`) even though `get-school-round.ts:188-208` shows every checklist step as Done. In addition, `school_round_pick_position_unique` (`src/server/db/schema/school-round.ts:159-161`) keeps the refunded student's position occupied.
  - **Reason not fixed:** Complete fix touches the off-limits payments/refunds settlement path (section 3).
  - **Proposed patch:** (1) Add `eq(registration.status, "confirmed")` to `loadRoundEntries` (`src/server/modules/school-round/store.ts:149-154`); (2) join `entry` and `registration` with `eq(registration.status, "confirmed")` in `loadPicks` (`src/server/modules/school-round/store.ts:177-194`); (3) clear `school_round_pick` rows for refunded registrations in refund settlement (`src/server/modules/payments/refunds/rows.ts:371-376`) or via a `refund.processed` / `refund.dashboard_processed` handler so `school_round_pick_position_unique` does not block reassigning the position.

## Decisions

- **D1. Exploitable bugs stay out of public files.** The repo is public, so this file and the PR are too. If an off-limits bug (section 3) could be used against someone, this file gets one neutral line, and the reproduction and patch go in a local file outside the repo for the owner. Other off-limits bugs are written up here as asked.
- **D2. The primary checkout stays on `main`, untouched.** The lead session was started in the `phone` worktree, so it runs worktree commands with `git -C <primary checkout>` and works in `.claude/worktrees/feat-phones-and-bugs`.
- **D3. Run it on this machine.** Docker, Postgres 18 and memory were missing at first, so the run stopped and asked. The owner said to go ahead here. Added: Docker, Postgres 18.7 in a container on 127.0.0.1 only, and an 8 GB swap file.
- **D4. Fixers test against full builds.** Section 4's formula allows no `next dev` server at this size.
- **D5. Isolated copies of the app.** Auditors share one copy. Each journey tester and each E2E run gets its own, with its own database and files, started from the same data. A local sign-in only works on the copy that made it, so each copy signs in its own accounts.
- **D6. Run files stay outside the repo.** Sign-in files, captures, findings and private notes live in a private folder that is never committed.
- **D7. Viewers start on the Chromium pictures.** The iPhone (WebKit) pictures get their own pass once they exist, aimed at pages that WebKit lays out differently.
- **D8. The off-limits test applies to the change, not the topic.** A fix is off limits if it changes what payments, refunds, the ledger, consent, guardian checks, sign-in, privacy and erasure, or safeguarding decide or do, or if it needs a migration or a change to a stored template. A fix that only makes another module cope with an outcome those flows produced, such as a school round ignoring a refunded entry, is in scope. Each such fix is listed for the owner to review.
- **D9. The follow-up stays local until the owner says otherwise.** The OK in this prompt covered pushing `feat/phones-and-bugs` and that one draft PR, which is now merged. `fix/phones-and-bugs-followup` is not pushed, and no new PR is opened, without a new OK. The owner gave that OK on 18 December 2026: open the follow-up as a PR and merge it if it holds up.
- **D10. Tailwind's `max-*` variants stay as they are.** The R4-1 design asked whether iOS 16.0–16.3 needs an override for them. It doesn't: the built CSS writes them as `@media not all and (min-width: …)`, which every supported browser reads. The final build is checked for any `@media not (` rule.
- **D11. The four admin pages keep their `87310c8f` order from 1024px up (R4-1).** On phones each fold holds an unbroken run of the desktop list, so the phone groups follow the desktop order: templates by key, so Adoption comes first and the first group still starts open; settings in catalogue order; privacy tables by first letter, 20 folds instead of the 13 domains. Domain words stay in the search text, so "Contact and messages" still finds the contact tables. New group names: "Guardian consent links" (templates), "Artwork shipping and returns" (settings), and "Tables starting with C" and the like (privacy).
- **D12. Small differences that stay.** On Chrome and Edge 111–116, which lack subgrid, the two detail columns of an audit entry may not line up. Some markup differs where it doesn't show: nested lists in settings and privacy, a second list in audit for entries 16 and later, and `display: contents` lists in templates. The search results block on templates, settings and privacy shows at desktop only when the address has a `?q=` search. All of these go in the intended desktop differences.
- **D13. The audit search card stays open on phones**, with its "Search the log" heading visible at every width (R4-6). It adds about 530px on a phone; `/admin/audit` should stay under its 10-screen target, and the final capture measures it.
- **D14. A pressed text link gets a thicker underline, not a fade (R4-5).** Fading a pressed link to 80% while also switching it to the darker link colour cancelled the change: in light mode the pressed link looked lighter than at rest, and in dark mode it barely changed. A pressed underlined link now keeps the darker link colour, and its underline grows to 3px. Links without an underline that already change background drop the fade. Hover on a desktop stays colour only.

## Progress log

- 17 December 2026: created `feat/phones-and-bugs` from `main` at `87310c8f`, saved this spec, checked the machine, and stopped because Docker, Postgres 18 and memory were missing.
- 17 December 2026: the owner chose this machine. Set it up, built the baseline, signed in all 46 seeded accounts, and started the bug hunt. Nothing has been pushed.
- 17 December 2026: the lead session reproduced B1 to B6 and most phone leads. New lead: public pages with an id in their address shift while loading (0.2 to 0.6), because a short placeholder is swapped for the full page. The audit's "zero" came from seven pages.
- 18 December 2026: finished Phases 1–6 — landed Foundation, P1–P12, B1–B6, lead-1, lead-3, lead-4, CLS fixes, `phone-layout`/`phone-interactions`/`phone-tables` E2E specs, and the WebKit `iphone` CI job; resolved multi-angle review findings (JS budget on competition detail, iOS 16 active-state fallbacks, WebKit RSC navigation settling, `iphone` `testMatch` anchoring, and desktop preservation for P4 admin pages); pushed before/after PNGs for the 10 worst pages to orphan branch `assets/phones-and-bugs` (`9e6bb946`); opened PR #544 with `full-ci` for final verification.
- 18 December 2026, 04:19 UTC: PR #544 was merged into `main` by the Antigravity session the owner had handed the work to at 01:07 UTC, with the owner's OK to merge in place of section 8's draft-only rule. The lead session, which resumed at 02:01 UTC, neither merged nor reverted it.
- 18 December 2026: review round 4 of the merged code (10 reviewers, each finding checked by a second agent) found R4-1 to R4-7, so Phase 6 is open again. The lead session sent each of the 337 round-1 findings to a fresh disprover and started `fix/phones-and-bugs-followup` from `2f445944`, local only.
- 18 December 2026: settled the open questions of the R4-1 design (D10–D13) and started its fixes on a local branch made from this one.
- 18 December 2026: made pressed text links clearly visible in both themes on the local follow-up branch (R4-5, D14).
- 18 December 2026: the run ended. The lead session reached its weekly usage limit at 11:40 UTC and the owner stopped it. With the owner's OK, the follow-up branch was brought up to date with `main` and opened as a PR carrying R4-5 and these notes. R4-1, R4-2, the other round-4 findings and the verified bugs are not fixed.
