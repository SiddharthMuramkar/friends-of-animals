# Images for the local Compose stack (docker-compose.yml). Production runs on
# Vercel and Neon from the prebuilt deploy (.github/workflows/
# deploy-production.yml); nothing here is deployed.
#
#   docker compose up -d --build --wait      # db + migrate + app, see docker-compose.yml
#   docker build -t foa-app .                # runner (default target)
#   docker build --target migrate -t foa-migrate .
#
# Targets:
#   runner   Next.js standalone server on :3000, as a non-root user.
#   migrate  Applies pending Drizzle migrations (`pnpm db:migrate`), then exits.

ARG NODE_IMAGE=node:26-trixie-slim

# ---- base: Node + pnpm --------------------------------------------------------
FROM ${NODE_IMAGE} AS base
# Node 26 ships without corepack, so install pnpm from npm.
RUN npm install --global pnpm@12.21.0 && npm cache clean --force
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ---- deps: every dependency (the build and the migrate target need dev deps) --
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ---- build: compile the Next.js app ------------------------------------------
FROM base AS build
# Prerendered pages bake in the canonical base URL (Open Graph URLs), so
# APP_URL is a build argument as well as a runtime variable. Empty falls back
# to http://localhost:3000.
ARG APP_URL=""
ENV APP_URL=${APP_URL}
# next.config.ts bakes the security headers (HSTS, X-Robots-Tag) from APP_ENV
# at build time, so an unset APP_ENV would ship non-production headers.
# Production needs APP_URL too; Compose passes local for both.
ARG APP_ENV=production
ENV APP_ENV=${APP_ENV}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# check:build fails the image on syntax iOS 16.0 can't parse (#51).
RUN pnpm build && pnpm check:build

# ---- migrate: one-shot migration runner ---------------------------------------
FROM base AS migrate
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY drizzle ./drizzle
COPY scripts ./scripts
# The migration script parses its env with the shared schema, which imports
# database-url.ts (and the lock key comes from there).
COPY src/env.schema.ts ./src/env.schema.ts
COPY src/server/db/database-url.ts ./src/server/db/database-url.ts
USER node
CMD ["pnpm", "db:migrate"]

# ---- runner: the standalone server --------------------------------------------
FROM ${NODE_IMAGE} AS runner
# The same APP_ENV at runtime as the headers were built with.
ARG APP_ENV=production
ENV APP_ENV=${APP_ENV} \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
# Owned by the non-root user so Next.js can write its cache under .next/.
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
