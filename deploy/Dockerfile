# THROWAWAY: stands in for #325's deploy/Dockerfile to exercise release.yml
ARG NODE_IMAGE=node:22-bookworm-slim
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS app
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.mjs assets.lock.json ./
COPY scripts/ scripts/
COPY public/ public/
COPY engine/ engine/
COPY src/ src/
RUN npm run build

FROM ${NODE_IMAGE} AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=8001 TLS=off STATIC_DIR=/app/dist
WORKDIR /app
COPY engine/ engine/
COPY server/ server/
COPY --from=deps /app/server/node_modules server/node_modules
COPY --from=app /src/dist dist
USER node
WORKDIR /app/server
EXPOSE 8001
CMD ["node", "index.js"]
