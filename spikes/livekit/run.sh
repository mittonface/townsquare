#!/usr/bin/env bash
# Runs the whole LiveKit voice spike (#38) against LiveKit in Docker, then
# stops the container. Not part of CI. From the project root:
#
#   npm run spike:voice            (MOVES=20 by default)
#
# Results land in spikes/livekit/results/; RESULTS.md interprets them.
set -euo pipefail
cd "$(dirname "$0")"
compose=(docker compose -f docker-compose.yml)

[ -d node_modules/livekit-client ] || npm ci --no-audit --no-fund
mkdir -p results
trap '"${compose[@]}" down >/dev/null 2>&1 || true' EXIT

status=0
"${compose[@]}" up -d
node adr-design.mjs 2>&1 | tee results/adr-design.log || status=1
node alternatives.mjs 2>&1 | tee results/alternatives.log || status=1
EXPECT=udp node tcp-fallback.mjs 2>&1 | tee results/tcp-fallback-udp.log || status=1

# Blackhole UDP: the server still advertises 7882/udp, which now goes nowhere.
LIVEKIT_UDP_HOST_PORT=17882 "${compose[@]}" up -d
EXPECT=tcp node tcp-fallback.mjs 2>&1 | tee results/tcp-fallback-tcp.log || status=1
exit $status
