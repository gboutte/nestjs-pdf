#!/bin/bash
# Build the benchmark image for one browser and run the benchmark against it.
# Usage: benchmark/run.sh <name> [browser] [-- extra bench.mjs options]
#   benchmark/run.sh baseline-chromium chromium
#   benchmark/run.sh shell chrome-headless-shell -- --headless shell --concurrency 1,2,5
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NAME="${1:?name required}"
BROWSER="${2:-chromium}"
shift $(( $# >= 2 ? 2 : 1 ))
[ "${1:-}" = "--" ] && shift

IMAGE="nestjs-pdf-bench:${BROWSER}"
docker build -q -f "$ROOT_DIR/benchmark/Dockerfile" -t "$IMAGE" --build-arg BROWSER="$BROWSER" "$ROOT_DIR" >/dev/null
node "$ROOT_DIR/benchmark/bench.mjs" --image "$IMAGE" --name "$NAME" --browser "$BROWSER" "$@"
