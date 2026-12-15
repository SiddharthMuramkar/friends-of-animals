# Friends of Animals

Web platform for Friends of Animals (FOA), a non-profit in India nurturing compassion for animals among children and young adults through creative competitions, community programmes, awareness, adoption, and fundraising.

## Stack

- **Framework:** Next.js (App Router, TypeScript, React)
- **Database:** PostgreSQL with Drizzle ORM
- **Styling:** Tailwind CSS
- **Testing:** Vitest (unit, integration, Postgres concurrency) and Playwright (end-to-end)
- **Tooling:** pnpm, oxlint, oxfmt

## Local setup

```sh
pnpm install
cp .env.example .env
pnpm db:migrate
pnpm db:seed
pnpm dev
```

## Daily checks

Use `pnpm test path/to/file.test.ts` for a single file or `pnpm test:watch path/to/file.test.ts` while editing. `pnpm test:changed` runs tests Vitest can trace to changes since the branch diverged from `origin/main`, including staged and uncommitted files. Pick a test explicitly for changes Vitest cannot trace through imports, such as SQL migrations or assets read from disk.

The standard suite runs locally with embedded Postgres and up to four workers. CI runs the whole suite on the PR. For a full local pass on macOS, use `lockf -k /tmp/heavy.lock pnpm check`. Use the same lock for other full runs such as `pnpm test`, `pnpm typecheck`, and `pnpm build`.

## Scripts

| Command             | Description                                            |
| ------------------- | ------------------------------------------------------ |
| `pnpm dev`          | Start the Next.js development server                   |
| `pnpm build`        | Build the application and worker image job             |
| `pnpm check`        | Run types, lint, format, and the standard Vitest suite |
| `pnpm check:build`  | Verify the built output                                |
| `pnpm typecheck`    | Run `next typegen` and TypeScript checking             |
| `pnpm lint`         | Run oxlint                                             |
| `pnpm format`       | Format files with oxfmt                                |
| `pnpm test`         | Run standard Vitest unit and integration tests         |
| `pnpm test:changed` | Run tests related to branch or working tree changes    |
| `pnpm test:pg`      | Run PostgreSQL concurrency tests                       |
| `pnpm test:e2e`     | Run Playwright end-to-end tests                        |
| `pnpm db:migrate`   | Apply Drizzle database migrations                      |
| `pnpm db:seed`      | Seed local development data                            |
