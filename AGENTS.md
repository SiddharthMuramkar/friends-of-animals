<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Local checks

Run the relevant test files or `pnpm test:changed` while editing. GitHub CI runs the full standard suite and a production build for each PR, so use full local checks when the change needs them. On macOS, run full test, build, and typecheck commands under `lockf -k /tmp/heavy.lock`.

## Branches and worktrees

Every branch and worktree lives as a direct child of `.claude/worktrees/<dir>`, where `<dir>` is the branch name with `/` replaced by `-` (for example, `feat/fix-ledger` → `.claude/worktrees/feat-fix-ledger`).

- Keep the primary repository checkout on `main`. Always create or check out non-`main` branches in a worktree under `.claude/worktrees/<dir>` instead of switching branches in the primary checkout or placing worktrees outside `.claude/worktrees/`.
- Run `git worktree add` from the primary repository root (never from inside another worktree, so worktrees stay direct children of `.claude/worktrees/`):
  - New branch: `git worktree add -b <branch> .claude/worktrees/<dir> <base>`
  - Existing branch: `git worktree add .claude/worktrees/<dir> <branch>`
- Clean up from the primary repository root once merged: `git worktree remove .claude/worktrees/<dir>` and delete the merged local branch.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`SiddharthMuramkar/friends-of-animals`), managed via the `gh` CLI with native sub-issues and issue dependencies. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical 5-role triage label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repo (`GLOSSARY.md` and `docs/adr/` at the repo root when present). See `docs/agents/domain.md`.
