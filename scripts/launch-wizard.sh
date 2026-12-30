#!/usr/bin/env bash
#
# A script that walks an operator through the full Friends of Animals contest
# production launch step by step (docs/launch-runbook.md §§2-6).
#
# Everything above the "STAGES" marker is the wizard library: do not hand-edit
# it. Author the per-step stages below the marker.

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────
# Wizard library: delightful, consistent UX, identical across every wizard.
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold || true); DIM=$(tput dim || printf '\033[2m'); RESET=$(tput sgr0 || true)
  BLUE=$(tput setaf 4 || true); GREEN=$(tput setaf 2 || true); YELLOW=$(tput setaf 3 || true)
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
# Keep every stage inside run_wizard and the last line as is: bash then parses
# the whole file before the first prompt, so an edit mid-run can't break it.
# ──────────────────────────────────────────────────────────────────────────

# Interactive contest production launch wizard (docs/launch-runbook.md §§2-6):
#   pnpm owner:launch-wizard
#   bash scripts/launch-wizard.sh [--dry-run] [--help]
#
# Run from the repository root after `pnpm install`, with the Vercel CLI
# linked to `friends-of-animals`. Secrets are read hidden, held in memory
# only for this run, delivered to Vercel through stdin and to local CLIs
# through process environments, and NEVER written to any `.env*` file or
# echoed to stdout/logs. Only non-secret operator choices (domain, origin,
# bucket name, region, snapshot IDs, non-secret env settings) are remembered
# in `.env.launch-wizard` (git-ignored, mode 0600) when not in `--dry-run`.

SITE_DOMAIN="friendsofanimals.dev"
LIVE_ORIGIN="https://friendsofanimals.dev"
LIVE_PROJECT="friends-of-animals"
DEFAULT_SENDER="receipts@friendsofanimals.dev"
VERCEL_TARGET="production"

RESEND_VARIABLES=(RESEND_API_KEY RESEND_REPLY_TO)
RESEND_OPTIONAL_VARIABLES=(RESEND_FROM RESEND_EMAIL_SCOPE)
RESEND_EMAIL_SCOPES=(donations contests all)
RESEND_REGIONS=(us-east-1 eu-west-1 sa-east-1 ap-northeast-1)

R2_SHARED_VARIABLES=(R2_ACCOUNT_ID R2_BUCKET)
R2_OPTIONAL_VARIABLES=(R2_JURISDICTION PUBLIC_ASSET_BASE_URL)
R2_JURISDICTIONS=(eu us fedramp)
R2_WEB_VARIABLES=(R2_WEB_ACCESS_KEY_ID R2_WEB_SECRET_ACCESS_KEY)
R2_WORKER_VARIABLES=(R2_WORKER_ACCESS_KEY_ID R2_WORKER_SECRET_ACCESS_KEY)
R2_MEDIA_VARIABLES=(R2_MEDIA_ACCESS_KEY_ID R2_MEDIA_SECRET_ACCESS_KEY)

FILE_PROCESSING_STEPS=(scan images stamping consent_uploads)
SANDBOX_REGIONS=(sin1 bom1)
SANDBOX_VARIABLES=(SANDBOX_REGION SANDBOX_CLAMAV_SNAPSHOT_ID SANDBOX_CLAMAV_AUTO_REFRESH SANDBOX_CERTIFICATE_SNAPSHOT_ID)
CORE_PRODUCTION_VARIABLES=(APP_ENV APP_URL DATABASE_URL WORKER_DATABASE_URL FOA_AUTH_SECRET FIELD_ENCRYPTION_KEYS FIELD_HMAC_KEY WORKOS_API_KEY WORKOS_CLIENT_ID WORKOS_COOKIE_PASSWORD NEXT_PUBLIC_SENTRY_DSN)
CSP_MODES=(report-only enforce)

STAGED_SETTINGS=(children.schoolConsentEnabled children.individualEnabled auth.signupMode sms.enabled contact.formEnabled)
KEEP_OFF_SETTINGS=(donations.enabled donations.recurringEnabled auctions.enabled clubs.enabled safeguarding.reportFormApproved ledger.accountantExport)

usage() {
  cat <<'EOF'
Usage: bash scripts/launch-wizard.sh [--dry-run] [--help]

Interactive contest production launch wizard (docs/launch-runbook.md §§2-6).
Exposed as: pnpm owner:launch-wizard

Stages:
  1. Vercel project & production preflight
  2. Domain DNS & Resend verification
  3. WorkOS custom mail & production auth checks
  4. Cloudflare R2 buckets, 3 scoped tokens & optional PUBLIC_ASSET_BASE_URL
  5. Vercel Sandbox snapshots (ClamAV & Gotenberg certificates)
  6. Vercel Production env vars & redeploy
  7. India pincodes directory import (pnpm directory:import-pincodes)
  8. Neon production readiness (site facts, legal reviews, consent docs, 2FA)
  9. Run pnpm owner:launch-check until 0 blockers remain
 10. Staged /admin/settings activation & smoke test (auth.signupMode="listed")
 11. Open public signups (auth.signupMode="open") & optional switches

Options:
  --dry-run   Walk every stage and run read-only checks without mutating
              Vercel, GitHub, Neon, or writing any local state file.
  -h, --help  Show this help and exit.
EOF
}

# check NAME [ARGS]: runs a read-only check from open-donations-check-cli.ts.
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

# check_vercel_env NAME...: verifies every variable name is listed on Vercel Production.
check_vercel_env() {
  vercel env ls "$VERCEL_TARGET" 2>&1 | check vercel-env "$@"
}

# until_ok CMD...: runs CMD until it exits 0. Ctrl-C stops the wizard; a re-run
# remembers non-secret answers.
until_ok() {
  until "$@"; do
    pause "Fix that, then press Enter to check again (Ctrl-C stops; re-run later)."
  done
}

# save_non_secret KEY VALUE: remembers a non-secret operator answer in ENV_FILE
# (mode 0600, git-ignored), or keeps it in memory only during --dry-run.
# NEVER pass any secret value here.
save_non_secret() {
  local key="$1" value="$2"
  if (( DRY_RUN )); then
    printf -v "$key" '%s' "$value"
    printf '  %s[dry-run]%s keeping %s in memory only (not writing %s)\n' \
      "$DIM" "$RESET" "$key" "$ENV_FILE"
  else
    write_env "$key" "$value"
  fi
}

# need_secret VAR "Prompt": asks hidden until VAR is non-empty. Never writes to disk.
need_secret() {
  local var="$1" prompt="$2"
  while [[ -z "${!var:-}" ]]; do ask_secret "$var" "$prompt"; done
}

# ask_and_keep VAR "Prompt": asks (visible) until non-empty, then saves non-secret value.
ask_and_keep() {
  local var="$1" prompt="$2"
  ask "$var" "$prompt"
  while [[ -z "${!var:-}" ]]; do ask "$var" "$prompt"; done
  save_non_secret "$var" "${!var}"
}

# ask_default_and_keep VAR "Prompt" "fallback": offers fallback when not yet saved.
ask_default_and_keep() {
  local var="$1" prompt="$2" fallback="$3" current
  current=$(_existing "$var" || true)
  if [[ -n "$current" ]]; then
    ask "$var" "$prompt"
  else
    ask "$var" "$prompt [default: $fallback]"
    if [[ -z "${!var:-}" ]]; then
      printf -v "$var" '%s' "$fallback"
    fi
  fi
  while [[ -z "${!var:-}" ]]; do ask "$var" "$prompt"; done
  save_non_secret "$var" "${!var}"
}

# vercel_env_set NAME VALUE sensitive|plain: sets NAME on Vercel Production via stdin.
# Never prints VALUE, even in --dry-run mode.
vercel_env_set() {
  local name="$1" value="$2" mode="$3" kind="--sensitive"
  [[ "$mode" == "plain" ]] && kind="--no-sensitive"
  if (( DRY_RUN )); then
    printf '  %s[dry-run]%s would set %s (%s) on Vercel %s\n' \
      "$DIM" "$RESET" "$name" "$mode" "$VERCEL_TARGET"
    return 0
  fi
  if printf '%s' "$value" | vercel env add "$name" --environment "$VERCEL_TARGET" --force "$kind" --yes >/dev/null 2>&1; then
    printf '  %s✓ set%s %s on Vercel %s\n' "$GREEN" "$RESET" "$name" "$VERCEL_TARGET"
  else
    warn "couldn't set $name: check \`vercel whoami\` and the linked project, then re-run"
    return 1
  fi
}

# ask_resend_region: validates against RESEND_REGIONS.
ask_resend_region() {
  RESEND_REGION=""
  ask_default_and_keep RESEND_REGION "Sending region (${RESEND_REGIONS[*]}):" "ap-northeast-1"
  until [[ " ${RESEND_REGIONS[*]} " == *" $RESEND_REGION "* ]]; do
    warn "Pick one of: ${RESEND_REGIONS[*]}"
    ask_and_keep RESEND_REGION "Sending region (${RESEND_REGIONS[*]}):"
  done
}

# valid_email VALUE: basic email shape check (mirrors Zod email rule at prompt time).
valid_email() {
  [[ "$1" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]
}

# valid_resend_from VALUE: empty, plain email, or "Display Name <email@domain>".
valid_resend_from() {
  local value="$1"
  local display_addr_re='^[^<>]+[[:space:]]*<[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+>$'
  [[ -z "$value" ]] && return 0
  if [[ "$value" == *$'\t'* || "$value" == *$'\r'* || "$value" == *$'\n'* ]]; then
    return 1
  fi
  if valid_email "$value"; then
    return 0
  fi
  [[ "$value" =~ $display_addr_re ]]
}

# ask_email_and_keep VAR "Prompt": asks until valid email, then saves non-secret value.
ask_email_and_keep() {
  local var="$1" prompt="$2"
  ask_and_keep "$var" "$prompt"
  until valid_email "${!var}"; do
    warn "Enter a plain email address, e.g. hello@$SITE_DOMAIN."
    ask_and_keep "$var" "$prompt"
  done
}

# ask_resend_from: optional RESEND_FROM override.
ask_resend_from() {
  local prompt="Optional RESEND_FROM override (Enter keeps default: Friends of Animals <$DEFAULT_SENDER>):"
  ask RESEND_FROM "$prompt"
  until valid_resend_from "$RESEND_FROM"; do
    warn 'RESEND_FROM must be an email address or "Display Name <email@domain>".'
    ask RESEND_FROM "$prompt"
  done
  if [[ -n "$RESEND_FROM" ]]; then
    save_non_secret RESEND_FROM "$RESEND_FROM"
  fi
}

# ask_resend_email_scope: validates against RESEND_EMAIL_SCOPES.
ask_resend_email_scope() {
  local prompt="Production RESEND_EMAIL_SCOPE (${RESEND_EMAIL_SCOPES[*]}):"
  ask_default_and_keep RESEND_EMAIL_SCOPE "$prompt" "contests"
  until [[ " ${RESEND_EMAIL_SCOPES[*]} " == *" $RESEND_EMAIL_SCOPE "* ]]; do
    warn "Pick one of: ${RESEND_EMAIL_SCOPES[*]}"
    ask_and_keep RESEND_EMAIL_SCOPE "$prompt"
  done
}

# ask_r2_account_id: 32 lower-case hex characters (src/env.schema.ts).
ask_r2_account_id() {
  local prompt="Cloudflare R2 Account ID (32 lower-case hex characters):"
  ask_and_keep R2_ACCOUNT_ID "$prompt"
  until [[ "$R2_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]]; do
    warn "R2_ACCOUNT_ID must be 32 lower-case hex characters."
    ask_and_keep R2_ACCOUNT_ID "$prompt"
  done
}

# ask_r2_bucket: 3-63 of a-z, 0-9, and - (src/env.schema.ts).
ask_r2_bucket() {
  local prompt="Private R2 bucket name (R2_BUCKET):"
  ask_and_keep R2_BUCKET "$prompt"
  until [[ "$R2_BUCKET" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]]; do
    warn "R2_BUCKET must be 3-63 lower-case letters, digits, or hyphens."
    ask_and_keep R2_BUCKET "$prompt"
  done
}

# ask_r2_jurisdiction: optional jurisdiction (eu | us | fedramp, or blank).
ask_r2_jurisdiction() {
  local prompt="Optional R2_JURISDICTION (${R2_JURISDICTIONS[*]}; Enter for default/APAC):"
  ask R2_JURISDICTION "$prompt"
  until [[ -z "$R2_JURISDICTION" || " ${R2_JURISDICTIONS[*]} " == *" $R2_JURISDICTION "* ]]; do
    warn "Leave blank or pick one of: ${R2_JURISDICTIONS[*]}"
    ask R2_JURISDICTION "$prompt"
  done
  if [[ -n "$R2_JURISDICTION" ]]; then
    save_non_secret R2_JURISDICTION "$R2_JURISDICTION"
  fi
}

# ask_public_asset_base_url: optional https:// custom domain for <R2_BUCKET>-public.
ask_public_asset_base_url() {
  local prompt="Optional PUBLIC_ASSET_BASE_URL for <R2_BUCKET>-public (https://... or Enter to leave off):"
  local normalized=""
  ask PUBLIC_ASSET_BASE_URL "$prompt"
  while [[ -n "$PUBLIC_ASSET_BASE_URL" ]]; do
    if normalized=$(pnpm -s exec tsx scripts/open-donations-check-cli.ts origin "$PUBLIC_ASSET_BASE_URL" 2>/dev/null); then
      PUBLIC_ASSET_BASE_URL="$normalized"
      save_non_secret PUBLIC_ASSET_BASE_URL "$PUBLIC_ASSET_BASE_URL"
      return 0
    fi
    warn "PUBLIC_ASSET_BASE_URL must be an https:// URL (or press Enter to leave off)."
    ask PUBLIC_ASSET_BASE_URL "$prompt"
  done
  return 0
}

# ask_sandbox_region: sin1 or bom1 (src/server/ports/sandbox-runner.ts).
ask_sandbox_region() {
  local prompt="Vercel Sandbox region (${SANDBOX_REGIONS[*]}):"
  ask_default_and_keep SANDBOX_REGION "$prompt" "sin1"
  until [[ " ${SANDBOX_REGIONS[*]} " == *" $SANDBOX_REGION "* ]]; do
    warn "Pick one of: ${SANDBOX_REGIONS[*]}"
    ask_and_keep SANDBOX_REGION "$prompt"
  done
}

# ask_snapshot_id VAR "Prompt": matches ^snap_[a-zA-Z0-9_-]+$.
ask_snapshot_id() {
  local var="$1" prompt="$2"
  ask_and_keep "$var" "$prompt"
  until [[ "${!var}" =~ ^snap_[a-zA-Z0-9_-]+$ ]]; do
    warn "$var must match snap_<id> (letters, digits, _ or -)."
    ask_and_keep "$var" "$prompt"
  done
}

# ask_bool_and_keep VAR "Prompt" "fallback": true or false.
ask_bool_and_keep() {
  local var="$1" prompt="$2" fallback="$3"
  ask_default_and_keep "$var" "$prompt" "$fallback"
  until [[ "${!var}" == "true" || "${!var}" == "false" ]]; do
    warn "Enter true or false."
    ask_and_keep "$var" "$prompt"
  done
}

# valid_file_processing VALUE: mirrors fileProcessingDependencyErrors in src/env.schema.ts.
valid_file_processing() {
  local raw="$1"
  [[ -z "$raw" ]] && return 0
  if [[ "$raw" == *, ]]; then
    warn "FILE_PROCESSING must not end with a trailing comma."
    return 1
  fi
  local has_scan=0 has_images=0 has_stamping=0 has_consent=0
  local step trimmed_step
  local -a parts
  IFS=',' read -r -a parts <<< "$raw"
  for step in "${parts[@]}"; do
    trimmed_step="${step#"${step%%[![:space:]]*}"}"
    trimmed_step="${trimmed_step%"${trimmed_step##*[![:space:]]}"}"
    if [[ -z "$trimmed_step" ]]; then
      warn "FILE_PROCESSING contains an empty step."
      return 1
    fi
    if [[ " ${FILE_PROCESSING_STEPS[*]} " != *" $trimmed_step "* ]]; then
      warn "Unknown FILE_PROCESSING step '$trimmed_step' (allowed: ${FILE_PROCESSING_STEPS[*]})."
      return 1
    fi
    case "$trimmed_step" in
      scan) has_scan=1 ;;
      images) has_images=1 ;;
      stamping) has_stamping=1 ;;
      consent_uploads) has_consent=1 ;;
    esac
  done
  if (( has_images && !has_scan )); then
    warn "FILE_PROCESSING invalid: images requires scan."
    return 1
  fi
  if (( has_consent && !has_scan )); then
    warn "FILE_PROCESSING invalid: consent_uploads requires scan."
    return 1
  fi
  if (( has_stamping && (!has_scan || !has_images) )); then
    warn "FILE_PROCESSING invalid: stamping requires scan and images."
    return 1
  fi
  return 0
}

# ask_file_processing: comma-separated subset of FILE_PROCESSING_STEPS (or empty for off).
ask_file_processing() {
  local prompt="FILE_PROCESSING steps (${FILE_PROCESSING_STEPS[*]}; comma-separated, or Enter for off):"
  ask FILE_PROCESSING "$prompt"
  until valid_file_processing "$FILE_PROCESSING"; do
    ask FILE_PROCESSING "$prompt"
  done
  if [[ -n "$FILE_PROCESSING" ]]; then
    save_non_secret FILE_PROCESSING "$FILE_PROCESSING"
  fi
}

# ask_db_target VAR "Prompt": requires <host>/<database> format for --target.
ask_db_target() {
  local var="$1" prompt="$2"
  ask_and_keep "$var" "$prompt"
  until [[ "${!var}" =~ ^[^/[:space:]]+/[^/[:space:]]+$ ]]; do
    warn "Enter <host>/<database>, e.g. ep-example.ap-southeast-1.aws.neon.tech/foa."
    ask_and_keep "$var" "$prompt"
  done
}

# run_launch_check: runs read-only `pnpm owner:launch-check` passing any in-memory
# config via child env only (never on argv, never written to disk).
run_launch_check() {
  local name db_url="${DATABASE_URL:-${DIRECT_URL:-${LAUNCH_CHECK_DB_URL:-}}}"
  if (( DRY_RUN )) && [[ -z "$db_url" ]]; then
    printf '  %s[dry-run]%s would run: pnpm owner:launch-check\n' "$DIM" "$RESET"
    return 0
  fi
  (
    if [[ -n "${LAUNCH_CHECK_DB_URL:-}" ]]; then export DATABASE_URL="$LAUNCH_CHECK_DB_URL"; fi
    # Stage 6 saw each of these on Vercel, but its secrets can't be read back.
    # The check only asks whether they are set.
    for name in RESEND_API_KEY "${R2_WEB_VARIABLES[@]}" "${R2_WORKER_VARIABLES[@]}" "${R2_MEDIA_VARIABLES[@]}"; do
      export "$name=${!name:-set-on-vercel}"
    done
    if [[ -n "${RESEND_REPLY_TO:-}" ]]; then export RESEND_REPLY_TO; fi
    if [[ -n "${RESEND_FROM:-}" ]]; then export RESEND_FROM; fi
    if [[ -n "${RESEND_EMAIL_SCOPE:-}" ]]; then export RESEND_EMAIL_SCOPE; fi
    if [[ -n "${R2_ACCOUNT_ID:-}" ]]; then export R2_ACCOUNT_ID; fi
    if [[ -n "${R2_BUCKET:-}" ]]; then export R2_BUCKET; fi
    if [[ -n "${R2_JURISDICTION:-}" ]]; then export R2_JURISDICTION; fi
    if [[ -n "${PUBLIC_ASSET_BASE_URL:-}" ]]; then export PUBLIC_ASSET_BASE_URL; fi
    if [[ -n "${FILE_PROCESSING:-}" ]]; then export FILE_PROCESSING; fi
    if [[ -n "${SANDBOX_REGION:-}" ]]; then export SANDBOX_REGION; fi
    if [[ -n "${SANDBOX_CLAMAV_SNAPSHOT_ID:-}" ]]; then export SANDBOX_CLAMAV_SNAPSHOT_ID; fi
    if [[ -n "${SANDBOX_CLAMAV_AUTO_REFRESH:-}" ]]; then export SANDBOX_CLAMAV_AUTO_REFRESH; fi
    if [[ -n "${SANDBOX_CERTIFICATE_SNAPSHOT_ID:-}" ]]; then export SANDBOX_CERTIFICATE_SNAPSHOT_ID; fi
    pnpm owner:launch-check
  )
}

run_wizard() {
  DRY_RUN=0
  while (( $# > 0 )); do
    case "$1" in
      --) shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) usage >&2; exit 2 ;;
    esac
  done

  if [[ ! -f scripts/launch-check.ts || ! -f scripts/open-donations-check-cli.ts ]]; then
    printf 'Run this from the repository root.\n' >&2
    exit 2
  fi
  for tool in pnpm vercel curl; do
    command -v "$tool" >/dev/null 2>&1 || { printf 'Needs %s on PATH.\n' "$tool" >&2; exit 2; }
  done

  ENV_FILE=".env.launch-wizard"
  TOTAL_STAGES=11

  # In-memory secret slots (never written to ENV_FILE or printed).
  RESEND_API_KEY=""
  R2_WEB_ACCESS_KEY_ID=""
  R2_WEB_SECRET_ACCESS_KEY=""
  R2_WORKER_ACCESS_KEY_ID=""
  R2_WORKER_SECRET_ACCESS_KEY=""
  R2_MEDIA_ACCESS_KEY_ID=""
  R2_MEDIA_SECRET_ACCESS_KEY=""
  LAUNCH_DIRECT_URL=""
  LAUNCH_CHECK_DB_URL=""

  if (( DRY_RUN )); then
    banner "Contest production launch (dry-run)"
  else
    banner "Contest production launch"
  fi

  # ── 1 ───────────────────────────────────────────────────────────────────
  stage "Vercel: project and production preflight"
  say "This wizard walks through docs/launch-runbook.md §§2-6 for production project $LIVE_PROJECT."
  if (( DRY_RUN )); then
    note "Dry-run active: read-only checks run, but Vercel/GitHub/Neon mutations and $ENV_FILE writes are skipped."
  fi
  warn "Never store DIRECT_URL or PROD_DIRECT_URL on Vercel; keep production secrets in your password manager."
  step "Vercel CLI signed in as:"
  vercel whoami 2>/dev/null | sed 's/^/      /' || warn "not signed in: run \`vercel login\`, then re-run"
  if [[ -f .vercel/project.json ]]; then
    note "      linked: $(grep -o '"project\(Name\|Id\)":"[^"]*"' .vercel/project.json | tr '\n' ' ' || true)"
  else
    warn "no linked project here: run \`vercel link\`, then re-run"
  fi
  confirm "Is this checkout linked to the Vercel project $LIVE_PROJECT?" \
    || { warn "Run \`vercel link\` to $LIVE_PROJECT, then re-run."; exit 1; }

  ask_default_and_keep SITE_DOMAIN "Production domain:" "$SITE_DOMAIN"
  ask_default_and_keep ORIGIN "Canonical https:// site origin:" "https://$SITE_DOMAIN"
  local normalized_origin=""
  until normalized_origin=$(pnpm -s exec tsx scripts/open-donations-check-cli.ts origin "$ORIGIN" 2>/dev/null); do
    warn "That isn't an https:// address."
    ask_and_keep ORIGIN "Canonical https:// site origin:"
  done
  if [[ "$normalized_origin" != "$ORIGIN" ]]; then
    save_non_secret ORIGIN "$normalized_origin"
  fi

  step "Checking core baseline variables on Vercel $VERCEL_TARGET:"
  note "      ${CORE_PRODUCTION_VARIABLES[*]}"
  until_ok check_vercel_env "${CORE_PRODUCTION_VARIABLES[@]}"
  step "Checking live deployment health at $ORIGIN/api/health:"
  until_ok check health "$ORIGIN"
  pause

  # ── 2 ───────────────────────────────────────────────────────────────────
  stage "Domain DNS & Resend verification"
  say "Resend delivers contest, guardian, judging, results, and certificate emails."
  say "Pick a sending region matching counsel's data-location advice (ap-northeast-1 is nearest India)."
  if confirm "Is Resend already installed on this Vercel team (e.g. from an earlier run)?"; then
    step "Your Resend resources:"
    vercel integration list 2>/dev/null | sed 's/^/      /' || true
    ask_and_keep RESEND_RESOURCE "The Resend resource's name, as listed:"
    if confirm "Connect Resend resource $RESEND_RESOURCE to Vercel $VERCEL_TARGET now?"; then
      if (( DRY_RUN )); then
        printf '  %s[dry-run]%s would run: vercel integration resource connect %s --environment %s\n' \
          "$DIM" "$RESET" "$RESEND_RESOURCE" "$VERCEL_TARGET"
      else
        vercel integration resource connect "$RESEND_RESOURCE" --environment "$VERCEL_TARGET" \
          || warn "couldn't connect it: connect the resource to $VERCEL_TARGET in the Vercel dashboard"
      fi
    else
      SKIPPED+=("Connect Resend resource $RESEND_RESOURCE to Vercel $VERCEL_TARGET")
    fi
  else
    ask_resend_region
    confirm "Install Resend for $SITE_DOMAIN in $RESEND_REGION on Vercel $VERCEL_TARGET now?" \
      || { warn "Stopped before installing Resend."; exit 1; }
    if (( DRY_RUN )); then
      printf '  %s[dry-run]%s would run: vercel integration add resend/resend-email --meta domain=%s --meta region=%s --environment %s --no-env-pull\n' \
        "$DIM" "$RESET" "$SITE_DOMAIN" "$RESEND_REGION" "$VERCEL_TARGET"
    else
      vercel integration add resend/resend-email \
        --meta "domain=$SITE_DOMAIN" --meta "region=$RESEND_REGION" \
        --environment "$VERCEL_TARGET" --no-env-pull \
        || warn "install didn't finish: complete it in the Vercel dashboard (Integrations → Resend)"
    fi
  fi

  step "Opening Resend Domains for $SITE_DOMAIN…"
  vercel integration open resend >/dev/null 2>&1 || open_url "https://resend.com/domains"
  step "Add/verify DNS records for $SITE_DOMAIN:"
  note "      TXT resend._domainkey.$SITE_DOMAIN (DKIM p=...)"
  note "      MX  send.$SITE_DOMAIN (*.amazonses.com)"
  note "      TXT send.$SITE_DOMAIN (v=spf1 ... include:amazonses.com ...)"
  note "      TXT _dmarc.$SITE_DOMAIN (v=DMARC1... recommended)"
  until_ok check resend-dns "$SITE_DOMAIN"
  confirm "Does Resend show $SITE_DOMAIN as Verified?" \
    || { warn "Re-run once Resend shows Verified."; exit 1; }

  ask_email_and_keep RESEND_REPLY_TO "FOA's monitored reply-to email address (RESEND_REPLY_TO):"
  ask_resend_from
  say "RESEND_EMAIL_SCOPE controls allowed production templates: donations (default), contests (contest launch), or all (also opens /contact & post-pilot)."
  ask_resend_email_scope

  if check_vercel_env RESEND_API_KEY; then
    if confirm "Set or rotate RESEND_API_KEY manually in Stage 6? (Answer N if Vercel Marketplace already provisioned it)"; then
      need_secret RESEND_API_KEY "Paste the production Resend API key (hidden):"
    fi
  else
    warn "RESEND_API_KEY is not listed on Vercel $VERCEL_TARGET yet."
    need_secret RESEND_API_KEY "Paste the production Resend API key (hidden):"
  fi
  pause

  # ── 3 ───────────────────────────────────────────────────────────────────
  stage "WorkOS: custom mail & production auth checks"
  say "WorkOS sends sign-in codes and authentication invitations through the same verified Resend domain."
  step "In Resend: API Keys → Create API Key → name workos-production, permission Full access, domain: all."
  step "Copy the key directly into WorkOS Production; it does not pass through this wizard."
  vercel integration open resend >/dev/null 2>&1 || open_url "https://resend.com/api-keys"
  pause "Created and copied the WorkOS Resend key? Press Enter to open WorkOS."
  open_url "https://dashboard.workos.com/environment/emails/providers"
  step "WorkOS Production → Emails → Providers → Resend → Enable. Paste the key and set sender on $SITE_DOMAIN."
  step "Verify Vercel Production WorkOS credentials:"
  note "      WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_COOKIE_PASSWORD"
  note "      Set WORKOS_PRODUCTION_CREDENTIALS_SHA256 if WORKOS_API_KEY is an opaque sk_ key (non-sk_live_)."
  note "      Confirm WORKOS_STAGING_RECIPIENTS is NOT set in Production."
  step "Send a WorkOS test email (or sign in at $ORIGIN with an email code) and confirm delivery in Resend → Emails."
  confirm "Did a WorkOS test sign-in email deliver through Resend and are Production WorkOS credentials verified?" \
    || { warn "Check WorkOS → Emails → Events and Production credentials, then re-run."; exit 1; }
  pause

  # ── 4 ───────────────────────────────────────────────────────────────────
  stage "Cloudflare R2: buckets, 3 scoped tokens & public assets"
  say "Private uploads, derivatives, and certificates use Cloudflare R2 with 3 separately scoped tokens."
  say "Sandboxes NEVER receive R2 tokens."
  open_url "https://dash.cloudflare.com/"
  step "Create the private bucket (R2_BUCKET) and set CORS allowing PUT and GET from $ORIGIN."
  step "Optional (public blog images): create <R2_BUCKET>-public and attach an HTTPS custom domain (PUBLIC_ASSET_BASE_URL)."
  ask_r2_account_id
  ask_r2_bucket
  ask_r2_jurisdiction
  ask_public_asset_base_url

  step "Create 3 separately scoped R2 API tokens (R2 → Manage R2 API Tokens):"
  note "      1. Website (R2_WEB_*):    presigned uploads & downloads on $R2_BUCKET"
  note "      2. Worker  (R2_WORKER_*): file sweeps & erasure on $R2_BUCKET"
  note "      3. Media   (R2_MEDIA_*):  scan, derivatives, certificates, ZIPs on $R2_BUCKET (and ${R2_BUCKET}-public if used)"
  if confirm "Enter the 3 scoped R2 token pairs now to upload to Vercel Production in Stage 6? (Answer N if already set on Vercel)"; then
    need_secret R2_WEB_ACCESS_KEY_ID "Website token Access Key ID (R2_WEB_ACCESS_KEY_ID, hidden):"
    need_secret R2_WEB_SECRET_ACCESS_KEY "Website token Secret Access Key (R2_WEB_SECRET_ACCESS_KEY, hidden):"
    need_secret R2_WORKER_ACCESS_KEY_ID "Worker token Access Key ID (R2_WORKER_ACCESS_KEY_ID, hidden):"
    need_secret R2_WORKER_SECRET_ACCESS_KEY "Worker token Secret Access Key (R2_WORKER_SECRET_ACCESS_KEY, hidden):"
    need_secret R2_MEDIA_ACCESS_KEY_ID "Media token Access Key ID (R2_MEDIA_ACCESS_KEY_ID, hidden):"
    need_secret R2_MEDIA_SECRET_ACCESS_KEY "Media token Secret Access Key (R2_MEDIA_SECRET_ACCESS_KEY, hidden):"
  fi
  pause

  # ── 5 ───────────────────────────────────────────────────────────────────
  stage "Vercel Sandbox: ClamAV & Gotenberg certificate snapshots"
  say "Malware scanning enforces a 48-hour ClamAV signature max-age (src/server/ports/clamav-signatures.ts)."
  say "Certificate PDF rendering uses infra/certificate-sandbox/Dockerfile (Gotenberg + Noto Sans & Devanagari)."
  ask_sandbox_region
  step "Build/verify a fresh ClamAV snapshot in $SANDBOX_REGION (EICAR + clean validation) and copy its snap_... ID."
  ask_snapshot_id SANDBOX_CLAMAV_SNAPSHOT_ID "Approved ClamAV snapshot ID (SANDBOX_CLAMAV_SNAPSHOT_ID, snap_...):"
  step "Nightly auto-refresh (SANDBOX_CLAMAV_AUTO_REFRESH=true) refreshes signatures every 24h in clamav_snapshot."
  ask_bool_and_keep SANDBOX_CLAMAV_AUTO_REFRESH "Enable nightly ClamAV auto-refresh? (true/false):" "true"
  step "Build/verify the Gotenberg certificate snapshot from infra/certificate-sandbox/ in $SANDBOX_REGION."
  ask_snapshot_id SANDBOX_CERTIFICATE_SNAPSHOT_ID "Approved Gotenberg certificate snapshot ID (SANDBOX_CERTIFICATE_SNAPSHOT_ID, snap_...):"
  confirm "Have both snapshots been verified in $SANDBOX_REGION (ClamAV EICAR+clean, Gotenberg test PDF)?" \
    || { warn "Verify both snapshots before setting them in Production, then re-run."; exit 1; }
  pause

  # ── 6 ───────────────────────────────────────────────────────────────────
  stage "Vercel: Production env vars & redeploy"
  say "FILE_PROCESSING controls upload & media capabilities (staged order: scan → scan,images → optional stamping,consent_uploads)."
  note "      Allowed steps: ${FILE_PROCESSING_STEPS[*]}"
  note "      Invariants: images requires scan; consent_uploads requires scan; stamping requires scan and images."
  ask_file_processing

  say "Ready to apply Production variables on Vercel $VERCEL_TARGET:"
  note "      Plain:     RESEND_REPLY_TO=$RESEND_REPLY_TO"
  note "      Plain:     RESEND_EMAIL_SCOPE=$RESEND_EMAIL_SCOPE"
  if [[ -n "${RESEND_FROM:-}" ]]; then note "      Plain:     RESEND_FROM=$RESEND_FROM"; fi
  note "      Plain:     R2_ACCOUNT_ID=$R2_ACCOUNT_ID, R2_BUCKET=$R2_BUCKET"
  if [[ -n "${R2_JURISDICTION:-}" ]]; then note "      Plain:     R2_JURISDICTION=$R2_JURISDICTION"; fi
  if [[ -n "${PUBLIC_ASSET_BASE_URL:-}" ]]; then note "      Plain:     PUBLIC_ASSET_BASE_URL=$PUBLIC_ASSET_BASE_URL"; fi
  if [[ -n "${FILE_PROCESSING:-}" ]]; then note "      Plain:     FILE_PROCESSING=$FILE_PROCESSING"; fi
  note "      Plain:     SANDBOX_REGION=$SANDBOX_REGION, SANDBOX_CLAMAV_SNAPSHOT_ID=$SANDBOX_CLAMAV_SNAPSHOT_ID"
  note "      Plain:     SANDBOX_CLAMAV_AUTO_REFRESH=$SANDBOX_CLAMAV_AUTO_REFRESH, SANDBOX_CERTIFICATE_SNAPSHOT_ID=$SANDBOX_CERTIFICATE_SNAPSHOT_ID"
  local -a queued_secrets=()
  if [[ -n "$RESEND_API_KEY" ]]; then queued_secrets+=(RESEND_API_KEY); fi
  if [[ -n "$R2_WEB_ACCESS_KEY_ID" ]]; then queued_secrets+=("${R2_WEB_VARIABLES[@]}" "${R2_WORKER_VARIABLES[@]}" "${R2_MEDIA_VARIABLES[@]}"); fi
  if (( ${#queued_secrets[@]} > 0 )); then
    note "      Sensitive: ${queued_secrets[*]} (values hidden; piped via stdin)"
  fi

  confirm "Set these variables on Vercel $VERCEL_TARGET now (replacing any existing values)?" \
    || { warn "Stopped before changing Vercel."; exit 1; }

  vercel_env_set RESEND_REPLY_TO "$RESEND_REPLY_TO" plain || exit 1
  vercel_env_set RESEND_EMAIL_SCOPE "$RESEND_EMAIL_SCOPE" plain || exit 1
  if [[ -n "${RESEND_FROM:-}" ]]; then vercel_env_set RESEND_FROM "$RESEND_FROM" plain || exit 1; fi
  if [[ -n "$RESEND_API_KEY" ]]; then vercel_env_set RESEND_API_KEY "$RESEND_API_KEY" sensitive || exit 1; fi

  vercel_env_set R2_ACCOUNT_ID "$R2_ACCOUNT_ID" plain || exit 1
  vercel_env_set R2_BUCKET "$R2_BUCKET" plain || exit 1
  if [[ -n "${R2_JURISDICTION:-}" ]]; then vercel_env_set R2_JURISDICTION "$R2_JURISDICTION" plain || exit 1; fi
  if [[ -n "${PUBLIC_ASSET_BASE_URL:-}" ]]; then vercel_env_set PUBLIC_ASSET_BASE_URL "$PUBLIC_ASSET_BASE_URL" plain || exit 1; fi

  if [[ -n "$R2_WEB_ACCESS_KEY_ID" ]]; then
    vercel_env_set R2_WEB_ACCESS_KEY_ID "$R2_WEB_ACCESS_KEY_ID" sensitive || exit 1
    vercel_env_set R2_WEB_SECRET_ACCESS_KEY "$R2_WEB_SECRET_ACCESS_KEY" sensitive || exit 1
    vercel_env_set R2_WORKER_ACCESS_KEY_ID "$R2_WORKER_ACCESS_KEY_ID" sensitive || exit 1
    vercel_env_set R2_WORKER_SECRET_ACCESS_KEY "$R2_WORKER_SECRET_ACCESS_KEY" sensitive || exit 1
    vercel_env_set R2_MEDIA_ACCESS_KEY_ID "$R2_MEDIA_ACCESS_KEY_ID" sensitive || exit 1
    vercel_env_set R2_MEDIA_SECRET_ACCESS_KEY "$R2_MEDIA_SECRET_ACCESS_KEY" sensitive || exit 1
  fi

  if [[ -n "${FILE_PROCESSING:-}" ]]; then vercel_env_set FILE_PROCESSING "$FILE_PROCESSING" plain || exit 1; fi
  vercel_env_set SANDBOX_REGION "$SANDBOX_REGION" plain || exit 1
  vercel_env_set SANDBOX_CLAMAV_SNAPSHOT_ID "$SANDBOX_CLAMAV_SNAPSHOT_ID" plain || exit 1
  vercel_env_set SANDBOX_CLAMAV_AUTO_REFRESH "$SANDBOX_CLAMAV_AUTO_REFRESH" plain || exit 1
  vercel_env_set SANDBOX_CERTIFICATE_SNAPSHOT_ID "$SANDBOX_CERTIFICATE_SNAPSHOT_ID" plain || exit 1

  local -a required_vercel_vars=(
    "${RESEND_VARIABLES[@]}"
    RESEND_EMAIL_SCOPE
    "${R2_SHARED_VARIABLES[@]}"
    "${R2_WEB_VARIABLES[@]}"
    "${R2_WORKER_VARIABLES[@]}"
    "${R2_MEDIA_VARIABLES[@]}"
    "${SANDBOX_VARIABLES[@]}"
  )
  if [[ -n "${RESEND_FROM:-}" ]]; then required_vercel_vars+=(RESEND_FROM); fi
  if [[ -n "${R2_JURISDICTION:-}" ]]; then required_vercel_vars+=(R2_JURISDICTION); fi
  if [[ -n "${PUBLIC_ASSET_BASE_URL:-}" ]]; then required_vercel_vars+=(PUBLIC_ASSET_BASE_URL); fi
  if [[ -n "${FILE_PROCESSING:-}" ]]; then required_vercel_vars+=(FILE_PROCESSING); fi

  step "Verifying every configured variable is listed on Vercel $VERCEL_TARGET:"
  until_ok check_vercel_env "${required_vercel_vars[@]}"

  say "RESEND_EMAIL_SCOPE, PUBLIC_ASSET_BASE_URL, and CSP_MODE apply at build time and runtime: redeploy main now."
  if confirm 'Start "Deploy production" from main now?'; then
    if (( DRY_RUN )); then
      printf '  %s[dry-run]%s would run: gh workflow run "Deploy production" --ref main\n' "$DIM" "$RESET"
    elif command -v gh >/dev/null 2>&1; then
      gh workflow run "Deploy production" --ref main
      step 'Watching "Deploy production" run:'
      gh run watch --exit-status || warn "the deploy run failed: inspect its logs before continuing"
    else
      SKIPPED+=('Run GitHub workflow "Deploy production" from main (gh CLI not found)')
      warn 'gh not found on PATH; trigger "Deploy production" in GitHub Actions, then continue.'
      pause "Deployed? Press Enter."
    fi
  else
    pause 'Deploy production yourself (gh workflow run "Deploy production" --ref main), then press Enter.'
  fi
  until_ok check health "$ORIGIN"
  pause

  # ── 7 ───────────────────────────────────────────────────────────────────
  stage "India pincodes directory import"
  say "Imports India Post's All India Pincode Directory CSV into pincode_location via DIRECT_URL (foa_migrator)."
  warn "Use Neon's direct endpoint (not -pooler). DIRECT_URL is never saved to .env* or Vercel."
  if confirm "Import India pincodes directory into Neon production now? (Answer N if already imported)"; then
    ask_and_keep PINCODES_CSV "Path to the India Post pincodes CSV file:"
    until [[ -f "$PINCODES_CSV" ]]; do
      warn "File not found: $PINCODES_CSV"
      ask_and_keep PINCODES_CSV "Path to the India Post pincodes CSV file:"
    done
    ask_db_target PINCODES_TARGET "Confirmed Neon direct target (<host>/<database>):"
    if ! (( DRY_RUN )) && [[ -z "${DIRECT_URL:-}" ]]; then
      need_secret LAUNCH_DIRECT_URL "Paste Neon direct foa_migrator URL for this import only (hidden, never saved):"
    fi
    if confirm "Run pnpm directory:import-pincodes $PINCODES_CSV --target $PINCODES_TARGET now?"; then
      if (( DRY_RUN )); then
        printf '  %s[dry-run]%s would run: pnpm directory:import-pincodes %s --target %s\n' \
          "$DIM" "$RESET" "$PINCODES_CSV" "$PINCODES_TARGET"
      else
        (
          if [[ -n "$LAUNCH_DIRECT_URL" ]]; then export DIRECT_URL="$LAUNCH_DIRECT_URL"; fi
          pnpm directory:import-pincodes "$PINCODES_CSV" --target "$PINCODES_TARGET"
        )
      fi
    else
      SKIPPED+=("Import pincodes: pnpm directory:import-pincodes $PINCODES_CSV --target $PINCODES_TARGET")
    fi
  fi
  pause

  # ── 8 ───────────────────────────────────────────────────────────────────
  stage "Neon production readiness: facts, legal reviews, consents & 2FA"
  say "Complete client deliverables and database readiness checks (docs/launch-runbook.md §§3-4):"
  open_url "$ORIGIN/admin/settings"
  step "1. In /admin/settings (Step-up), set org.legalName, org.registrationType, org.registrationNumber, org.pan (and org.foaFacilityAddress if a contest asks for original artwork)."
  open_url "$ORIGIN/admin/cms/site_facts"
  step "2. Publish site_facts (email, phone, address, socials, grievanceOfficer, certificateSignatory.name & .title)."
  until_ok check health "$ORIGIN" --require-org-facts
  open_url "$ORIGIN/admin/cms#legal-review"
  step "3. Record counsel approval for all 5 legal pages, then publish them: privacy, terms, safeguarding, childProtection, refunds."
  step '4. In /admin/settings (Step-up), save auth.signupMode="listed" with its sign-off issue number. Until then sign-up is really closed, for listed people too.'
  step "5. Confirm two staff accounts with 2FA / Step-up active: a Competition Manager prepares results and another person approves them. Invite the second from the WorkOS dashboard after allowlisting their email."
  step "6. Publish pinned consent documents at /admin/consent-documents (competition_terms, privacy_notice, participation) and attach to contests. For schools, also publish school_participation_declaration."
  step "7. Set competition_fee rows (0 paise for free contests) on every published/upcoming contest."
  step "8. Confirm Neon PITR retention and restore drill (pnpm db:check-migration-ledger && pnpm db:verify on a temp branch)."
  confirm "Are staff admins (2FA), site facts, legal reviews, consent documents, and fees ready?" \
    || { warn "Finish those items first, then re-run."; exit 1; }
  pause

  # ── 9 ───────────────────────────────────────────────────────────────────
  stage "Launch check: verify 0 blockers remain"
  say "Runs read-only pnpm owner:launch-check (SELECT queries + env presence; never prints secrets)."
  say "Repeats until 0 blockers remain (exit code 0)."
  if ! (( DRY_RUN )) && [[ -z "${DATABASE_URL:-}" && -z "${DIRECT_URL:-}" ]]; then
    need_secret LAUNCH_CHECK_DB_URL "Paste a production Postgres URL for read-only launch-check (hidden, never saved):"
  fi
  until_ok run_launch_check
  pause

  # ── 10 ──────────────────────────────────────────────────────────────────
  stage 'Staged /admin/settings activation & smoke test (auth.signupMode="listed")'
  say 'Stay on auth.signupMode="listed" (invite-only allowlist) until the production smoke test is clean.'
  open_url "$ORIGIN/admin/settings"
  step "Confirm deferred pilot switches stay OFF:"
  note "      ${KEEP_OFF_SETTINGS[*]}"
  step "Turn on minor routes in order (Step-up), each with its sign-off issue number (counsel and the safeguarding lead) and its consent documents published:"
  note "      1. children.schoolConsentEnabled = true"
  note "      2. children.individualEnabled = true"
  step 'Keep auth.signupMode="listed" and run the full production smoke test (docs/launch-runbook.md §6):'
  note "      • Allowlist test coordinator + second staff approver; publish free smoke-test contest"
  note "      • Register & verify test school, enrol 2 fake students, upload 2 benign PNGs (verify foa-scan + foa-media)"
  note "      • Complete school round, FoA verification, judging, two-person results release, certificate PDF & /verify/<number>"
  note "      • Curate into /gallery, confirm display-name-only output, withdraw consent and verify purge"
  step "Clean up all smoke-test data (unpublish gallery items, archive/remove smoke contest & school, remove temp allowlist emails)."
  confirm 'Did the production smoke test pass end-to-end while auth.signupMode="listed"?' \
    || { warn "Resolve smoke-test issues while signups stay invite-only, then re-run."; exit 1; }
  confirm "Have all smoke-test entries, test accounts, and gallery items been cleaned up?" \
    || { warn "Clean up smoke-test data before opening public signups, then re-run."; exit 1; }
  pause

  # ── 11 ──────────────────────────────────────────────────────────────────
  stage "Open public signups & optional post-launch switches"
  confirm 'Ready to flip auth.signupMode="open" in /admin/settings to open public signups?' \
    || { warn 'Stopped with auth.signupMode="listed". Re-run when ready to open signups.'; exit 1; }
  open_url "$ORIGIN/admin/settings"
  step 'In /admin/settings (Step-up), set auth.signupMode="open" and enter the sign-off issue number.'
  pause 'Flipped auth.signupMode="open"? Press Enter to open the live site.'
  open_url "$ORIGIN"
  open_url "$ORIGIN/competitions"
  confirm "Do the public homepage and /competitions load cleanly with zero smoke-test data?" \
    || { warn 'Flip auth.signupMode back to "listed" immediately and inspect logs.'; exit 1; }

  say "Optional post-launch switches (activate only when prerequisites are met; docs/launch-runbook.md §5):"
  step "contact.formEnabled = true (/admin/settings) — requires RESEND_EMAIL_SCOPE=all on Vercel (build + runtime) + redeploy and active monitoring of $RESEND_REPLY_TO."
  step "sms.enabled = true — requires MSG91 DLT approval, MSG91_* env vars, and all 8 SMS DLT template IDs."
  step "Post-contest switches: invitations.enabled, volunteers.applicationsOpen, surveys.enabled, privacy.erasureEnabled, retention.enforce."
  step "CSP enforcement: set CSP_MODE=enforce (build + runtime; allowed: ${CSP_MODES[*]}) after 7+ days of clean /api/csp-report logs."
  note "Instant rollback for every switch is documented in docs/launch-runbook.md §7."
  note "When FoA later opens online donations separately, run: pnpm owner:open-donations"
  pause

  finish
}

run_wizard "$@"; exit
