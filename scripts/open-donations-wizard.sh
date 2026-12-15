#!/usr/bin/env bash
#
# A script that walks an operator through opening online donations step by step.
#
# Everything above the "STAGES" marker is the wizard library: do not hand-edit
# it. Author the per-step stages below the marker.

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library: delightful, consistent UX, identical across every wizard.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
  BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# Author sets this at the top of the stages section.
TOTAL_STAGES=0

_STAGE_INDEX=0
ENV_FILE="${ENV_FILE:-.env}"
WRITTEN_ENV=()    # KEYs written to ENV_FILE this run
WRITTEN_SECRET=() # secret NAMEs set this run
SKIPPED=()        # things we couldn't do (e.g. gh missing)

# _clear wipes the terminal so only the current step is on screen. No-op when
# output isn't a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# banner "Title" shows the opening frame: what this wizard does.
banner() {
  _clear
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  %s stages%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  You drive the browser; this wizard tells you exactly what to do and\n' "$DIM"
  printf '  captures the values you copy back. Stop any time with Ctrl-C and re-run\n'
  printf '  later, since it remembers values already saved.%s\n' "$RESET"
  pause "Ready to start?"
}

# stage "Name" clears the screen, then announces a stage and shows progress.
# Clearing keeps only the current step on screen.
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain instruction line.
say()  { printf '  %s\n' "$1"; }
# step "..." is a numbered-feeling action the human takes in the browser.
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

# open_url URL opens it in the human's browser, cross-platform incl. WSL.
open_url() {
  local url="$1"
  printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "couldn't open a browser, so visit it manually: $url"
}

# pause "msg" waits for the human to confirm they've done the manual part.
pause() {
  printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"
  read -r _ || true
}

# confirm "question" is a y/N gate; returns success on yes.
confirm() {
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

# _existing KEY: current value of KEY in ENV_FILE, if any, with write_env's single
# quotes or a plain dotenv double-quoted value undone.
_existing() {
  [[ -f "$ENV_FILE" ]] || return 1
  local line value sq="'\\''"; line=$(grep -E "^${1}=" "$ENV_FILE" | tail -n1) || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then value="${value:1:${#value}-2}"; value="${value//"$sq"/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
    [[ "$value" == *[\\\$\"]* ]] && return 1   # escapes, $ or ": can't decode safely; ask again
  fi
  printf '%s' "$value"
}

# ask KEY "Prompt" reads a value into $KEY. Offers the existing .env value as
# a default on re-runs (Enter keeps it). Visible input (non-secret), edited
# with Readline. Fails at EOF with no input.
ask() {
  local key="$1" prompt="$2" current input s=$'\001' e=$'\002' p rc=0
  current=$(_existing "$key" || true)
  # Readline needs the colour codes wrapped in \001..\002 to place the cursor.
  p="  $s$BOLD$e$prompt$s$RESET$e "
  [[ -n "$current" ]] && p+="$s$DIM$e[Enter keeps current]$s$RESET$e "
  read -e -r -p "$p" input || rc=1
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# ask_secret KEY "Prompt" is like ask, but input is hidden.
ask_secret() {
  local key="$1" prompt="$2" current input rc=0
  current=$(_existing "$key" || true)
  if [[ -n "$current" ]]; then
    printf '  %s%s%s %s[Enter keeps current]%s ' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
  else
    printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
  fi
  read -rs input || rc=1
  printf '\n'
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

# write_env KEY VALUE upserts KEY='VALUE' into ENV_FILE (replaces any existing
# line) and sets $KEY. Idempotent. Creates ENV_FILE at mode 0600; writes through
# a symlink and keeps an existing file's mode.
write_env() {
  local key="$1" value="$2" tmp sq="'\\''"
  [[ -e "$ENV_FILE" ]] || (umask 077 && : > "$ENV_FILE")
  tmp=$(mktemp)
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$key" "${value//\'/$sq}" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  printf -v "$key" '%s' "$value"
  WRITTEN_ENV+=("$key")
  printf '  %s✓ wrote%s %s → %s\n' "$GREEN" "$RESET" "$key" "$ENV_FILE"
}

# set_secret NAME VALUE sets a GitHub Actions repo secret via gh. Falls back
# to a warning (and records it) if gh is unavailable or unauthenticated.
set_secret() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if printf '%s' "$value" | gh secret set "$name" >/dev/null 2>&1; then
      WRITTEN_SECRET+=("$name")
      printf '  %s✓ set%s GitHub secret %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub secret $name (set it manually: gh secret set $name)")
  warn "skipped GitHub secret $name: gh not ready; set it later"
}

# set_var NAME VALUE sets a GitHub Actions repo variable (non-secret).
set_var() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if gh variable set "$name" --body "$value" >/dev/null 2>&1; then
      printf '  %s✓ set%s GitHub variable %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub variable $name")
  warn "skipped GitHub variable $name, gh not ready; set it later"
}

# finish clears, then shows a closing summary of everything configured.
finish() {
  _clear
  printf '\n%s%s  ✓ Setup complete%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#WRITTEN_ENV[@]} ))    && note "wrote ${#WRITTEN_ENV[@]} value(s) to $ENV_FILE: ${WRITTEN_ENV[*]}"
  (( ${#WRITTEN_SECRET[@]} )) && note "set ${#WRITTEN_SECRET[@]} GitHub secret(s): ${WRITTEN_SECRET[*]}"
  if (( ${#SKIPPED[@]} )); then
    printf '\n'; warn "still to do by hand:"
    for s in "${SKIPPED[@]}"; do note "  - $s"; done
  fi
  printf '\n'
}

# ──────────────────────────────────────────────────────────────────────────
# STAGES: author this section. One stage() per step the human takes.
# Replace the example below. Set TOTAL_STAGES to match the stages you write.
# Keep every stage inside run_wizard and the last line as is: bash then parses
# the whole file before the first prompt, so an edit mid-run can't break it.
# ──────────────────────────────────────────────────────────────────────────

# Open one-time online Donations: Razorpay, Resend, WorkOS
# email, the Vercel variables, the pre-flight checks, `donations.enabled`,
# then one ₹100 donation and its refund.
#
#   bash scripts/open-donations-wizard.sh test   # Razorpay test mode, on the
#                                               # protected rehearsal Preview
#   bash scripts/open-donations-wizard.sh live   # live keys, friendsofanimals.dev
#
# Run it from the repo root after `pnpm install`, with the Vercel CLI linked
# to the right project (live: friends-of-animals; test: the rehearsal
# project) and, for live, `gh` signed in. Each check runs
# scripts/open-donations-check-cli.ts. Secrets are typed hidden, passed to
# Vercel and the checks through stdin or the environment, and never printed
# or written to disk. Only non-secret answers (the origin, the key id, the
# reply-to address, the Resend region or resource name) are kept, in
# .env.open-donations-<mode> (git-ignored), so a re-run offers them again.

SITE_DOMAIN="friendsofanimals.dev"
LIVE_ORIGIN="https://friendsofanimals.dev"
LIVE_PROJECT="friends-of-animals"
SENDER="receipts@friendsofanimals.dev"
WEBHOOK_PATH="/api/webhooks/razorpay"
WEBHOOK_EVENTS=(payment.captured payment.failed order.paid refund.created refund.processed refund.failed)
RAZORPAY_VARIABLES=(RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET)
RESEND_VARIABLES=(RESEND_API_KEY RESEND_REPLY_TO)
RESEND_REGIONS=(us-east-1 eu-west-1 sa-east-1 ap-northeast-1)
EXPIRY_SCHEDULE="nightly-repair"

# check NAME [ARGS]: one check from scripts/open-donations-check-cli.ts. Secrets
# reach it only through the environment the caller sets.
check() {
  local out rc=0
  out=$(pnpm -s exec tsx scripts/open-donations-check-cli.ts "$@" 2>&1) || rc=$?
  if (( rc == 0 )); then
    printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$out"
  else
    printf '  %s✗ %s%s\n' "$YELLOW" "$out" "$RESET"
  fi
  return "$rc"
}

# until_ok CMD...: runs CMD (usually `check …`, or `bypassed check …` for a
# check of the deployment) until it passes. Ctrl-C stops the wizard; a
# re-run keeps the non-secret answers.
until_ok() {
  until "$@"; do
    pause "Fix that, then press Enter to check again (Ctrl-C stops; re-run later)."
  done
}

# need_secret VAR "Prompt": asks, hidden, unless VAR already holds a value
# from an earlier stage of this run. Never empty.
need_secret() {
  local var="$1" prompt="$2"
  while [[ -z "${!var:-}" ]]; do ask_secret "$var" "$prompt"; done
}

# ask_and_keep VAR "Prompt": asks (visible) until VAR has a value, then
# writes it to ENV_FILE so a re-run offers it again. Non-secret answers only.
ask_and_keep() {
  local var="$1" prompt="$2"
  ask "$var" "$prompt"
  while [[ -z "${!var:-}" ]]; do ask "$var" "$prompt"; done
  write_env "$var" "${!var}"
}

# bypassed CMD...: runs CMD with the Preview's bypass secret in its
# environment (test mode only), never on its command line.
bypassed() {
  if [[ -n "${BYPASS_SECRET:-}" ]]; then
    VERCEL_AUTOMATION_BYPASS_SECRET="$BYPASS_SECRET" "$@"
  else
    "$@"
  fi
}

# check_webhook ORIGIN: the signed probe, with the webhook secret (and the
# Preview's bypass secret) in its environment only.
check_webhook() {
  RAZORPAY_WEBHOOK_SECRET="$RAZORPAY_WEBHOOK_SECRET" bypassed check webhook "$1"
}

# vercel_env_set NAME VALUE sensitive|plain: sets NAME on the target
# environment through stdin, replacing any old value. Prints nothing of it.
vercel_env_set() {
  local name="$1" value="$2" kind="--sensitive"
  [[ "$3" == "plain" ]] && kind="--no-sensitive"
  if printf '%s' "$value" | vercel env add "$name" --environment "$VERCEL_TARGET" --force "$kind" --yes >/dev/null 2>&1; then
    printf '  %s✓ set%s %s on Vercel %s\n' "$GREEN" "$RESET" "$name" "$VERCEL_TARGET"
  else
    warn "couldn't set $name: check \`vercel whoami\` and the linked project, then re-run"
    return 1
  fi
}

# ask_resend_region: asks for (and keeps) one of Resend's sending regions.
ask_resend_region() {
  RESEND_REGION=""
  ask_and_keep RESEND_REGION "Sending region (${RESEND_REGIONS[*]}):"
  until [[ " ${RESEND_REGIONS[*]} " == *" $RESEND_REGION "* ]]; do
    warn "Pick one of: ${RESEND_REGIONS[*]}"
    ask_and_keep RESEND_REGION "Sending region:"
  done
}

run_wizard() {

MODE="${1:-}"
if [[ "$MODE" != "test" && "$MODE" != "live" ]]; then
  printf 'Usage: bash scripts/open-donations-wizard.sh test|live\n' >&2
  exit 2
fi
if [[ ! -f scripts/open-donations-check-cli.ts ]]; then
  printf 'Run this from the repository root.\n' >&2
  exit 2
fi
for tool in pnpm vercel curl; do
  command -v "$tool" >/dev/null 2>&1 || { printf 'Needs %s on PATH.\n' "$tool" >&2; exit 2; }
done
if [[ "$MODE" == "live" ]]; then
  command -v gh >/dev/null 2>&1 || { printf 'Live mode needs gh (GitHub CLI).\n' >&2; exit 2; }
  VERCEL_TARGET="production"
  RAZORPAY_MODE_NAME="Live"
else
  VERCEL_TARGET="preview"
  RAZORPAY_MODE_NAME="Test"
fi
ENV_FILE=".env.open-donations-$MODE"

# Test mode adds stage 13: an unpaid donation expires.
if [[ "$MODE" == "test" ]]; then TOTAL_STAGES=13; else TOTAL_STAGES=12; fi

banner "Open online donations ($MODE mode)"

# ── 1 ─────────────────────────────────────────────────────────────────────
stage "Vercel: the project and the deployment"
if [[ "$MODE" == "live" ]]; then
  say "Live mode changes the production project, $LIVE_PROJECT, and its Production variables."
  warn "Do this only after database cutover and initial staff super admin bootstrap are done,"
  warn "and with the online donations code deployed from main."
else
  say "Test mode uses the protected rehearsal Preview, its own"
  say "Vercel project, and its Preview variables. Never the production project."
fi
step "The Vercel CLI is signed in as:"
vercel whoami 2>/dev/null | sed 's/^/      /' || warn "not signed in: run \`vercel login\`, then re-run"
if [[ -f .vercel/project.json ]]; then
  note "      linked: $(grep -o '"project\(Name\|Id\)":"[^"]*"' .vercel/project.json | tr '\n' ' ' || true)"
else
  warn "no linked project here: run \`vercel link\`, then re-run"
fi
if [[ "$MODE" == "live" ]]; then
  confirm "Is this checkout linked to the Vercel project $LIVE_PROJECT?" || { warn "Run \`vercel link\` to $LIVE_PROJECT, then re-run."; exit 1; }
  ORIGIN="$LIVE_ORIGIN"
else
  confirm "Is this checkout linked to the rehearsal project (not $LIVE_PROJECT)?" || { warn "Run \`vercel link\` to the rehearsal project, then re-run."; exit 1; }
  ask_and_keep ORIGIN "The rehearsal Preview's https:// address:"
  until ORIGIN=$(pnpm -s exec tsx scripts/open-donations-check-cli.ts origin "$ORIGIN" 2>/dev/null); do
    warn "That isn't an https:// address."
    ask_and_keep ORIGIN "The rehearsal Preview's https:// address:"
  done
  write_env ORIGIN "$ORIGIN"
  step "Vercel → the rehearsal project → Settings → Deployment Protection →"
  step "Protection Bypass for Automation: copy the secret."
  ask_secret BYPASS_SECRET "Paste the bypass secret (hidden; Enter if the Preview isn't protected):"
fi
note "Deployment: $ORIGIN · Vercel environment: $VERCEL_TARGET"
pause

# ── 2 ─────────────────────────────────────────────────────────────────────
stage "Razorpay: $RAZORPAY_MODE_NAME API keys"
if [[ "$MODE" == "live" ]]; then
  say "Live keys need Razorpay's KYC done: the NGO's documents, the signatory's"
  say "video KYC, and $SITE_DOMAIN verified as the website (Razorpay reads its policy pages)."
  confirm "Is the KYC approved and the website verified?" || { warn "Finish KYC first, then re-run."; exit 1; }
fi
open_url "https://dashboard.razorpay.com/"
step "Switch the Dashboard to $RAZORPAY_MODE_NAME Mode (top bar)."
step "Account & Settings → API Keys (under Website and app settings) → Generate Key."
step "Save the key id and secret in the password manager: Razorpay never shows the secret again."
ask_and_keep RAZORPAY_KEY_ID "Paste the Key Id (rzp_${MODE}_…):"
until RAZORPAY_KEY_ID="$RAZORPAY_KEY_ID" check key-id "$MODE"; do
  ask_and_keep RAZORPAY_KEY_ID "Paste the Key Id (rzp_${MODE}_…):"
done
need_secret RAZORPAY_KEY_SECRET "Paste the Key Secret (hidden):"
until RAZORPAY_KEY_ID="$RAZORPAY_KEY_ID" RAZORPAY_KEY_SECRET="$RAZORPAY_KEY_SECRET" check razorpay-keys; do
  RAZORPAY_KEY_SECRET=""
  need_secret RAZORPAY_KEY_SECRET "Paste the Key Secret again (hidden):"
done
pause

# ── 3 ─────────────────────────────────────────────────────────────────────
stage "Razorpay: the webhook"
say "Razorpay tells the site about payments and refunds here. The site checks every"
say "webhook's signature with its secret, then asks Razorpay for the real record."
step "Account & Settings → Webhooks (under Website and app settings) → + Add New Webhook."
if [[ "$MODE" == "live" ]]; then
  step "URL: $ORIGIN$WEBHOOK_PATH"
else
  step "URL: $ORIGIN$WEBHOOK_PATH?x-vercel-protection-bypass=<the bypass secret>"
  note "  (the query lets Razorpay past the Preview's protection; type the secret yourself)"
  note "  Razorpay asks for an OTP in test mode: 754081."
fi
step "Secret: a new random value from the password manager (not the key secret)."
step "Alert Email: the owner's address. Active Events, exactly these:"
for event in "${WEBHOOK_EVENTS[@]}"; do note "      $event"; done
step "Create Webhook."
need_secret RAZORPAY_WEBHOOK_SECRET "Paste the webhook Secret you entered (hidden):"
note "The deployment checks this secret in stage 8, after the redeploy."
pause

# ── 4 ─────────────────────────────────────────────────────────────────────
stage "Resend: install it on Vercel"
say "Resend sends the donation emails. It comes from the Vercel Marketplace,"
say "which creates the Resend account, adds $SITE_DOMAIN and provisions production's RESEND_API_KEY."
say "Its sending region is where Resend processes the emails: an owner decision"
say "(ap-northeast-1, Tokyo, is the nearest to India; check it against counsel's data-location"
say "answer). Pick the plan at install: Free covers the pilot's volume."
if [[ "$MODE" == "live" ]]; then
  if confirm "Is Resend already installed on this Vercel team (e.g. from an earlier run)?"; then
    step "Your Resend resources:"
    vercel integration list 2>/dev/null | sed 's/^/      /' || true
    ask RESEND_RESOURCE "The Resend resource's name, as listed:"
    write_env RESEND_RESOURCE "$RESEND_RESOURCE"
    vercel integration resource connect "$RESEND_RESOURCE" --environment "$VERCEL_TARGET" \
      || warn "couldn't connect it: connect the resource to this project's $VERCEL_TARGET in the Vercel dashboard"
  else
    ask_resend_region
    say "Next: Vercel installs Resend. Choose the plan when asked and accept Resend's terms."
    confirm "Install Resend for $SITE_DOMAIN in $RESEND_REGION on Vercel $VERCEL_TARGET now?" || { warn "Stopped before installing."; exit 1; }
    vercel integration add resend/resend-email \
      --meta "domain=$SITE_DOMAIN" --meta "region=$RESEND_REGION" \
      --environment "$VERCEL_TARGET" --no-env-pull \
      || warn "the install didn't finish: complete it in the Vercel dashboard (Integrations → Resend)"
  fi
else
  # The rehearsal has its own provider credentials. The Marketplace
  # resource's RESEND_API_KEY is production's, so it never reaches the Preview.
  say "The rehearsal never gets production's Resend key (it uses rehearsal-only"
  say "credentials). It sends with its own key, on the same Resend account and domain."
  if ! confirm "Is Resend already installed on this Vercel team (e.g. from an earlier run)?"; then
    ask_resend_region
    say "Next: Vercel installs Resend on the team, connected to no project. Choose the plan"
    say "when asked and accept Resend's terms. Live mode connects it to production later."
    confirm "Install Resend for $SITE_DOMAIN in $RESEND_REGION on the Vercel team now?" || { warn "Stopped before installing."; exit 1; }
    vercel integration add resend/resend-email \
      --meta "domain=$SITE_DOMAIN" --meta "region=$RESEND_REGION" --no-connect \
      || warn "the install didn't finish: complete it in the Vercel dashboard (Integrations → Resend), connected to no project"
  fi
  note "If an earlier run connected the Resend resource to this project, disconnect it first:"
  note "      vercel integration resource disconnect <the resource's name>"
  step "Opening Resend (signed in through Vercel)…"
  vercel integration open resend >/dev/null 2>&1 || open_url "https://resend.com/api-keys"
  step "API Keys → Create API Key. Name: rehearsal. Permission: Sending access."
  step "Domain: $SITE_DOMAIN. Add. Copy the key (Resend shows it once)."
  need_secret RESEND_API_KEY "Paste the rehearsal's Resend key (hidden):"
  confirm "Set RESEND_API_KEY on Vercel $VERCEL_TARGET (replacing any old value)?" || { warn "Stopped before changing Vercel."; exit 1; }
  vercel_env_set RESEND_API_KEY "$RESEND_API_KEY" sensitive || exit 1
fi
step "Checking that Vercel $VERCEL_TARGET now has RESEND_API_KEY:"
until vercel env ls "$VERCEL_TARGET" 2>&1 | check vercel-env RESEND_API_KEY; do
  if [[ "$MODE" == "live" ]]; then
    pause "Connect Resend to this project's $VERCEL_TARGET environment, then press Enter."
  else
    pause "Set the rehearsal's own RESEND_API_KEY on $VERCEL_TARGET (Vercel → Settings → Environment Variables), then press Enter."
  fi
done
pause

# ── 5 ─────────────────────────────────────────────────────────────────────
stage "Resend: verify $SITE_DOMAIN"
step "Opening Resend (signed in through Vercel)…"
vercel integration open resend >/dev/null 2>&1 || open_url "https://resend.com/domains"
step "Domains → $SITE_DOMAIN. $SITE_DOMAIN's DNS is on Vercel: click Auto configure"
step "(or add the Records tab's DKIM, MX and SPF records exactly), then Verify DNS Records."
step "Add a DMARC record too if Resend suggests one (Resend → Domains → DMARC)."
until_ok check resend-dns "$SITE_DOMAIN"
step "Wait until Resend shows the domain as Verified (minutes, at most 72 hours)."
say "The site sends from: Friends of Animals <$SENDER>, with replies to FOA's contact address."
confirm "Does Resend show $SITE_DOMAIN as Verified?" || { warn "Re-run once Resend shows Verified."; exit 1; }
note "Optional: the adapter's live check sends one email to Resend's test inbox. With a"
note "Resend key in your shell (Resend → API Keys; the Vercel one is sensitive), run only its file:"
note "      RESEND_API_KEY=… pnpm test:live src/server/ports/email-resend.live.test.ts"
pause

# ── 6 ─────────────────────────────────────────────────────────────────────
stage "WorkOS: send its email through Resend"
say "WorkOS sends the sign-in codes and invitations. Pointing it at the same Resend"
say "account and domain gives FOA one sender."
if [[ "$MODE" == "live" ]]; then
  say "Use the WorkOS Production environment."
else
  say "Use the WorkOS Staging environment (the rehearsal's)."
fi
step "In Resend: API Keys → Create API Key, name it workos-$MODE, permission Full access"
step "(WorkOS reads the verified domains with it), domain: all. Copy it straight into WorkOS;"
step "it doesn't come through this wizard."
vercel integration open resend >/dev/null 2>&1 || open_url "https://resend.com/api-keys"
pause "Created and copied? Press Enter to open WorkOS."
open_url "https://dashboard.workos.com/environment/emails/providers"
step "Emails → Providers → Resend → Enable. Paste the key. Sender: an address on $SITE_DOMAIN"
step "($SENDER). Save."
step "Test it: if the page offers a test email, send one to your own inbox. Otherwise sign in"
step "at $ORIGIN with an email code. Check it arrives, and Resend → Emails lists it as delivered."
confirm "Did the WorkOS email arrive through Resend?" || { warn "Check WorkOS → Emails → Events for the failure, then re-run."; exit 1; }
pause

# ── 7 ─────────────────────────────────────────────────────────────────────
stage "Vercel: the $VERCEL_TARGET variables"
say "Sets the three Razorpay values (sensitive) and RESEND_REPLY_TO on Vercel $VERCEL_TARGET."
say "The website and the Worker read the same project variables."
need_secret RAZORPAY_KEY_SECRET "Paste the Razorpay Key Secret (hidden):"
need_secret RAZORPAY_WEBHOOK_SECRET "Paste the Razorpay webhook Secret (hidden):"
ask_and_keep RESEND_REPLY_TO "FOA's contact address, where replies to donation emails go:"
confirm "Set ${RAZORPAY_VARIABLES[*]} and RESEND_REPLY_TO on Vercel $VERCEL_TARGET (replacing old values)?" || { warn "Stopped before changing Vercel."; exit 1; }
vercel_env_set RAZORPAY_KEY_ID "$RAZORPAY_KEY_ID" sensitive || exit 1
vercel_env_set RAZORPAY_KEY_SECRET "$RAZORPAY_KEY_SECRET" sensitive || exit 1
vercel_env_set RAZORPAY_WEBHOOK_SECRET "$RAZORPAY_WEBHOOK_SECRET" sensitive || exit 1
vercel_env_set RESEND_REPLY_TO "$RESEND_REPLY_TO" plain || exit 1
until vercel env ls "$VERCEL_TARGET" 2>&1 | check vercel-env "${RAZORPAY_VARIABLES[@]}" "${RESEND_VARIABLES[@]}"; do
  pause "Set the missing ones in Vercel → Settings → Environment Variables, then press Enter."
done
pause

# ── 8 ─────────────────────────────────────────────────────────────────────
stage "Redeploy, then check the deployment"
say "Variables take effect only in a new deployment."
if [[ "$MODE" == "live" ]]; then
  step "Confirm \"CI gate\" is green on main before deploying."
  if confirm "Start \"Deploy production\" from main now?"; then
    gh workflow run "Deploy production" --ref main
    step "Pick the new \"Deploy production\" run to watch:"
    gh run watch --exit-status || warn "the deploy run failed: read its log before going on"
  else
    pause "Deploy production yourself (gh workflow run \"Deploy production\" --ref main), then press Enter."
  fi
else
  step "Build and deploy the reviewed revision:"
  note "      vercel pull --yes --environment=preview"
  note "      lockf -k /tmp/heavy.lock vercel build"
  note "      pnpm exec tsx scripts/check-vercel-output.ts"
  note "      vercel deploy --prebuilt"
  step "Point the rehearsal's address at the new deployment if it doesn't follow it."
  pause "Deployed? Press Enter."
fi
until_ok bypassed check health "$ORIGIN"
# The probe is a signed foa.setup_probe event: the deployment stores it once as
# an ignored gateway_webhook_event row. On the rehearsal that's throwaway
# data; in live mode it is a row in the production database, so ask first.
if [[ "$MODE" == "live" ]]; then
  say "The webhook check posts one signed test event (foa.setup_probe). The site stores it"
  say "once, as an ignored row in the production database's gateway_webhook_event table."
fi
if [[ "$MODE" == "test" ]] || confirm "Send the signed test event to $ORIGIN (adds that one production row)?"; then
  until_ok check_webhook "$ORIGIN"
else
  SKIPPED+=("the webhook secret check: stage 11 checks Razorpay's deliveries answered 200")
  note "Skipped. Stage 11 checks the webhook another way: Razorpay's deliveries answered 200."
fi
pause

# ── 9 ─────────────────────────────────────────────────────────────────────
stage "Pre-flight checks"
if [[ "$MODE" == "live" ]]; then
  confirm "Did the protected Preview pass the Razorpay test mode and Resend rehearsal?" || { warn "Record the test rehearsal before opening live donations."; exit 1; }
  open_url "$ORIGIN/admin/settings"
  step "Set FOA's confirmed legal name, registration type and number, and PAN."
  step "In /admin/cms, publish the confirmed address, contact and grievance officer details."
  until_ok bypassed check health "$ORIGIN" --require-org-facts
  step "Show the accountant a sample Receipt with these facts and its numbering."
  confirm "Has the accountant approved the Receipt?" || { warn "Get accountant approval first, then re-run."; exit 1; }

  open_url "$ORIGIN/contact"
  confirm "Is RESEND_REPLY_TO the published FOA contact email shown on /contact?" || { warn "Make the Reply-To and public contact email match, then re-run."; exit 1; }

  open_url "$ORIGIN/admin/cms#legal-review"
  step "Record counsel's approval for the Privacy and Terms revisions and current Refunds text."
  step "Publish the approved Privacy and Terms versions using Step-up."
  APPROVED_POLICY_VERSIONS=()
  for policy in privacy terms; do
    ask POLICY_VERSION "The approved /$policy version shown in CMS:"
    if [[ ! "$POLICY_VERSION" =~ ^[1-9][0-9]*$ ]]; then
      warn "Enter a published version number, then re-run."
      exit 1
    fi
    open_url "$ORIGIN/$policy"
    step "Wait for the public page to load. Compare its donation wording with the approved text."
    confirm "Does /$policy show Version $POLICY_VERSION and the approved wording, with no Draft notice?" || { warn "Publish the exact approved version, then re-run."; exit 1; }
    APPROVED_POLICY_VERSIONS+=("$policy=$POLICY_VERSION")
  done
  open_url "$ORIGIN/refunds"
  confirm "Does /refunds show the exact approved donation wording, with no Draft notice?" || { warn "Deploy and record counsel review of the current Refunds text, then re-run."; exit 1; }
else
  step "Use the protected Preview's synthetic organisation facts and test inbox."
fi
step "From a separate controlled inbox, send a test message to the RESEND_REPLY_TO address."
confirm "Did the staff member responsible for replies receive the test message?" || { warn "Verify the Reply-To inbox before opening donations, then re-run."; exit 1; }
step "Two finance staff can sign in with their second factor: one requests a refund, the"
step "other approves it (nobody may decide their own request)."
confirm "Are two finance staff ready?" || { warn "Invite them first, then re-run."; exit 1; }
pause

# ── 10 ────────────────────────────────────────────────────────────────────
stage "Open donations"
open_url "$ORIGIN/admin/settings"
step "Sign in as the super admin. Settings → donations.enabled → on (asks for Step-up)."
step "Leave donations.recurringEnabled and org.has80G off: the launch is one-time gifts only."
if [[ "$MODE" == "test" ]]; then
  step "Also donations.pendingExpiryHours → 1, the shortest, so stage 13 sees a donation expire."
fi
pause "Turned on? Press Enter to open /donate."
open_url "$ORIGIN/donate"
confirm "Does /donate show the donation form (not \"Online giving isn't open yet\")?" || { warn "Check the setting, then re-run."; exit 1; }
pause

# ── 11 ────────────────────────────────────────────────────────────────────
stage "Give ₹100"
if [[ "$MODE" == "live" ]]; then
  warn "This is real money from your own card or UPI."
  confirm "Make a live ₹100 donation now?" || { warn "Stopped before the live donation."; exit 1; }
else
  open_url "https://razorpay.com/docs/payments/payments/test-card-details/"
  step "Pay with a Razorpay test card or the test UPI id from that page."
  note "If Checkout says payments aren't set up, check the three RAZORPAY_* are rzp_test_ keys on the Preview target."
fi
open_url "$ORIGIN/donate"
if [[ "$MODE" == "test" ]]; then
  step "First, for stage 13: start a ₹100 gift, then close Checkout without paying."
  EXPIRY_STARTED=$(date '+%H:%M')
  note "Started about $EXPIRY_STARTED. It stays pending; leave it."
  pause "Closed Checkout unpaid? Press Enter."
fi
step "Give ₹100 as a guest, to an inbox you control. Pay in Razorpay Checkout."
confirm "Does the thank-you page say the gift was received?" || { warn "Check /admin/donations and payment review."; exit 1; }
step "The thank-you email arrives from $SENDER with a Receipt link."
confirm "Did the email arrive?" || { warn "Check Resend → Emails, and the outbox (notifications)."; exit 1; }
step "Open the Receipt link. Check the FOA-RCPT-… number, ₹100 and organisation details."
confirm "Does the Receipt open with those details and no 80G section?" || exit 1
if [[ "$MODE" == "test" ]]; then
  open_url "$ORIGIN/receipts/request"
  step "Ask for a new link with the same email and the FOA-RCPT-… number."
  confirm "Did a second email arrive, and does its link open the Receipt?" || { warn "Check Resend → Emails and the outbox."; exit 1; }
fi
step "Razorpay → Webhooks → this webhook: the deliveries answered 200."
confirm "Did the webhook deliveries succeed?" || { warn "Check the URL, the events and the secret (stage 3)."; exit 1; }
pause

# ── 12 ────────────────────────────────────────────────────────────────────
stage "Refund it"
open_url "$ORIGIN/admin/donations"
step "First finance user: open the donation → Request refund, with a reason."
step "Second finance user: Refunds → the request → Approve (Step-up). The Worker sends it."
step "Wait until the refund shows refunded (Razorpay may take a few minutes)."
confirm "Is the refund refunded?" || { warn "Check /admin/refunds and Razorpay → Refunds."; exit 1; }
step "The refund notice email arrives, and the Receipt link now shows it cancelled."
confirm "Did the refund email arrive and the Receipt show cancelled?" || { warn "Check Resend → Emails and the outbox."; exit 1; }
if [[ "$MODE" == "live" ]]; then
  step "Record the date, commit, ${APPROVED_POLICY_VERSIONS[*]}, the Refunds review and reply inbox result."
  step "Leave out names, addresses, payment ids and secrets."
fi
pause

if [[ "$MODE" == "test" ]]; then
# ── 13 (test mode) ────────────────────────────────────────────────────────
stage "An unpaid donation expires"
say "The gift you left unpaid in stage 11 expires an hour after it started, at the next run"
say "of the $EXPIRY_SCHEDULE schedule. The rehearsal's schedules are off, so run it once yourself."
note "A wrong-amount payment can't be made through Checkout: it is proven against the fakes"
note "only (src/server/modules/donations/test-mode-path.test.ts)."
pause "Wait until an hour after ${EXPIRY_STARTED:-it started}, then press Enter."
step "Run $EXPIRY_SCHEDULE once on the rehearsal: Vercel → the rehearsal project → Observability →"
step "Schedules → the Preview's environment → $EXPIRY_SCHEDULE → Run Schedule. Or, from this checkout:"
note "      vercel schedules invoke $EXPIRY_SCHEDULE --user <your Vercel user id>"
note "  (the rehearsal is a CLI deployment, so its schedules are your user's; never production's)"
open_url "$ORIGIN/admin/donations"
step "After a minute or two: the unpaid gift shows expired; the paid one is still refunded."
confirm "Does the unpaid gift show expired?" || { warn "Check the schedule's execution and the Worker's errors, then run it again."; exit 1; }
open_url "$ORIGIN/admin/settings"
step "Set donations.pendingExpiryHours → 24 again (the default)."
step "Record the date, commit and pass/fail: no names, addresses, payment ids or secrets."
pause
fi

finish
}

run_wizard "$@"; exit
