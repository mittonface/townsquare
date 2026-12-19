# syntax=docker/dockerfile:1.7
#
# The game server image (ADR 0002 phase 8; infra/README.md). Build it from the
# repository root, because the server loads the engine from ../engine:
#
#   docker build -f server/Dockerfile -t townsquare-server .
#
# server/Dockerfile.dockerignore keeps the context to server/ and engine/.
# The base image is multi-arch; production runs it on ARM64 (Graviton).

# Pinned by digest (the multi-arch index, so ARM64 production and x64 dev both
# resolve); Dependabot's docker entry (.github/dependabot.yml) proposes new
# digests. The tag is kept for people to read.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE} AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
# argon2 ships prebuilt binaries for linux x64 and arm64 (glibc), so no
# compiler is needed
RUN npm ci --omit=dev \
 && npm cache clean --force

FROM ${NODE_IMAGE}
# openssl: the entrypoint makes a throwaway certificate for the ALB -> task hop
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Amazon RDS certificate authorities, so DATABASE_URL can use
# sslmode=verify-full (RDS for PostgreSQL 17 requires TLS). Checked against
# the bundle as published on 2026-10-14 (#174): a changed bundle fails the
# build instead of going into the image unseen. When AWS publishes a new one,
# check it and update the checksum (shasum -a 256 global-bundle.pem).
ADD --chmod=644 --checksum=sha256:90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b \
    https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem

ENV NODE_ENV=production \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem \
    PORT=8001

WORKDIR /app
COPY engine/ engine/
COPY server/ server/
COPY --from=deps /app/server/node_modules server/node_modules

# The TLS mode (server/config.js, #320). Production (ECS) sets no TLS
# variables and gets TLS=on: behind the ALB the certificate only encrypts the
# ALB -> task hop (an ALB does not validate target certificates), so without
# TLS_CERT/TLS_KEY the entrypoint makes a self-signed one per container start
# instead of baking a key into the image. Self-hosters behind a
# TLS-terminating proxy (Caddy, a PaaS) set TLS=off and get plain HTTP, with
# Secure cookies and every other production rule kept.
COPY --chmod=755 <<'SH' /usr/local/bin/townsquare-entrypoint
#!/bin/sh
set -eu
if { [ -z "${TLS:-}" ] || [ "${TLS}" = "on" ]; } && [ -z "${TLS_CERT:-}" ] && [ -z "${TLS_KEY:-}" ] && [ "${NODE_ENV:-}" != "development" ]; then
  dir="$(mktemp -d)"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -days 3650 -subj "/CN=townsquare-origin" \
    -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
  export TLS=on TLS_CERT="$dir/cert.pem" TLS_KEY="$dir/key.pem"
fi
exec "$@"
SH

USER node
WORKDIR /app/server
EXPOSE 8001
ENTRYPOINT ["/usr/local/bin/townsquare-entrypoint"]
CMD ["node", "index.js"]
