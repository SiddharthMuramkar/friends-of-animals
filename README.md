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

## Scripts

| Command            | Description                                       |
| ------------------ | ------------------------------------------------- |
| `pnpm dev`         | Start the Next.js development server              |
| `pnpm build`       | Build the application and worker image job        |
| `pnpm check`       | Run typecheck, lint, format check, and unit tests |
| `pnpm check:build` | Verify the built output                           |
| `pnpm typecheck`   | Run `next typegen` and TypeScript checking        |
| `pnpm lint`        | Run oxlint                                        |
| `pnpm format`      | Format files with oxfmt                           |
| `pnpm test`        | Run Vitest suite                                  |
| `pnpm test:pg`     | Run PostgreSQL concurrency tests                  |
| `pnpm test:e2e`    | Run Playwright end-to-end tests                   |
| `pnpm db:migrate`  | Apply Drizzle database migrations                 |
| `pnpm db:seed`     | Seed local development data                       |
