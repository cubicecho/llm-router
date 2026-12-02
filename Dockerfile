# syntax=docker/dockerfile:1

# ── Stage 1: build ────────────────────────────────────────────────────────────
# Full node image (matches engines >=26); builds the app.
FROM node:26-slim AS builder

WORKDIR /app

# Copy workspace manifests first so the dependency layer caches independently
# of source changes.
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY app/package.json ./app/

RUN npm ci

# Copy the rest of the source (.dockerignore excludes node_modules, data, dist, .git)
COPY . .

# app vite build (app/dist)
RUN npm run build

# ── Stage 2: headless runtime ─────────────────────────────────────────────────
# The server without the web UI: /v1, /w/<slug>/v1, /props, /healthz and
# /graphql, and a JSON 404 for anything else. `--target headless` builds it,
# and never runs the builder stage.
FROM node:26-slim AS headless

WORKDIR /app

# Workspace manifests + production dependencies. `npm ci --omit=dev` also
# creates the node_modules/@llm-router/shared → ../../shared workspace symlink
# that the server needs at runtime (see below).
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY app/package.json ./app/

RUN npm ci --omit=dev && npm cache clean --force

# Nothing is compiled: Node strips the types, and the sources are the build output.
COPY shared ./shared
COPY server/src ./server/src
COPY server/drizzle ./server/drizzle

ENV NODE_ENV=production
# Where a 1.x router kept its files, which the first start imports.
ENV DATA_DIR=/data

RUN mkdir -p /data

VOLUME /data

EXPOSE 3000

# /healthz needs no token and answers 200 once the server is listening.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e 'fetch("http://localhost:" + (process.env.PORT || 3000) + "/healthz").then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'

CMD ["node", "server/src/index.ts"]

# ── Stage 3: runtime with the web UI (the default target) ─────────────────────
# The headless image plus the built UI, which the server serves when
# app/dist exists. Keep this stage last so a plain `docker build` makes it.
FROM headless

COPY --from=builder /app/app/dist ./app/dist
