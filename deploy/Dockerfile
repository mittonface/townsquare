# syntax=docker/dockerfile:1.7
#
# The self-host image (#318, #325): one container serves the built app, the
# accounts API and the game's WebSockets on one origin (STATIC_DIR, #323), as
# plain HTTP for a TLS-terminating proxy in front (TLS=off, #320). The Docker
# Compose stack (deploy/compose/) runs it behind Caddy; the release workflow
# publishes it as ghcr.io/mittonface/townsquare (#324). Production (ECS) uses
# server/Dockerfile instead and is unaffected by this file.
#
# Build it from the repository root:
#
#   docker build -f deploy/Dockerfile -t townsquare .
#
# deploy/Dockerfile.dockerignore keeps the build context small.
#
# Multi-arch: the app is built once on the build machine's own platform
# (BUILDPLATFORM; dist/ is the same for every architecture), and only the
# server's dependencies are installed for the target (argon2 ships prebuilt
# binaries for linux x64 and arm64 with glibc, so no compiler is needed).

# The same base as server/Dockerfile, pinned by digest (the multi-arch index).
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

# --- The app (dist/) ----------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS app
# git: scripts/fetch-assets.mjs fetches the character icons pinned in
# assets.lock.json
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# the icons first: this layer stays cached until assets.lock.json changes
COPY assets.lock.json ./
COPY scripts/ scripts/
RUN npm run fetch-assets
# only what the app's build reads, so a server-only change reuses this stage
COPY index.html vite.config.mjs tsconfig*.json ./
COPY public/ public/
COPY engine/ engine/
COPY src/ src/
# The site's public address, for the link-preview (og:) tags in index.html;
# the default is the upstream instance's. deploy/compose passes
# https://$SITE_DOMAIN when it builds the image itself.
ARG VITE_SITE_URL=
RUN npx vite build

# --- The server's dependencies, for the target platform -----------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# --- The image ----------------------------------------------------------------
FROM ${NODE_IMAGE}

# Defaults for running behind a TLS proxy (deploy/compose/.env.example has
# every setting). NODE_ENV=production still needs ALLOWED_ORIGINS, and
# DATABASE_URL for accounts and live games; TRUST_PROXY is left to whoever
# knows how many proxies are in front.
ENV NODE_ENV=production \
    PORT=8001 \
    TLS=off \
    STATIC_DIR=/app/dist \
    AVATAR_DIR=/data/avatars

WORKDIR /app
COPY engine/ engine/
COPY server/ server/
COPY --from=deps /app/server/node_modules server/node_modules
COPY --from=app /src/dist dist/

# uploaded avatars (mount a volume here to keep them)
RUN mkdir -p /data/avatars && chown node:node /data/avatars
VOLUME /data/avatars

USER node
WORKDIR /app/server
EXPOSE 8001
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 8001}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "index.js"]
