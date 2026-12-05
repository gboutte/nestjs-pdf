#!/bin/bash
# Run the benchmark for several browser configurations, one after the other.
# Each line of the matrix file: <name> <browser> <buildId|tag> <headless>
#   chrome-hs-158  chrome-headless-shell  158.0.8127.107  shell
#   chromium-latest chromium              latest          true
# Each scenario runs in a fresh container so leaked processes never leak into the next measure.
# Usage: benchmark/matrix.sh benchmark/matrix.txt [extra bench.mjs options]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MATRIX="${1:?matrix file required}"
shift
SCENARIOS="${SCENARIOS:-simple heavy}"

grep -vE '^\s*(#|$)' "$MATRIX" | while read -r NAME BROWSER VERSION HEADLESS; do
  IMAGE="nestjs-pdf-bench:${NAME}"
  if [[ "$VERSION" =~ ^[0-9] ]]; then
    VERSION_ARGS=(--build-arg BUILD_ID="$VERSION")
  else
    VERSION_ARGS=(--build-arg BROWSER_TAG="$VERSION")
  fi
  echo "=== $NAME ($BROWSER $VERSION, headless=$HEADLESS)"
  if ! docker build -q -f "$ROOT_DIR/benchmark/Dockerfile" -t "$IMAGE" \
      --build-arg BROWSER="$BROWSER" "${VERSION_ARGS[@]}" "$ROOT_DIR" >/dev/null; then
    echo "[$NAME] image build failed, skipping"
    continue
  fi
  for SCENARIO in $SCENARIOS; do
    node "$ROOT_DIR/benchmark/bench.mjs" --image "$IMAGE" --name "${NAME}-${SCENARIO}" \
      --browser "$BROWSER" --headless "$HEADLESS" --scenarios "$SCENARIO" "$@" </dev/null || true
  done
done
