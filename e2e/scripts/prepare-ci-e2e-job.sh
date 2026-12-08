#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

SKIP_IMAGE_BUILD="${GHOST_E2E_SKIP_IMAGE_BUILD:-false}"

cd "$REPO_ROOT"

echo "Preparing CI E2E job"
echo "E2E image: ${GHOST_E2E_IMAGE:-ghost-e2e:local}"
echo "Skip image build: ${SKIP_IMAGE_BUILD}"

if [[ "$SKIP_IMAGE_BUILD" != "true" ]]; then
    echo "Base image: ${GHOST_E2E_BASE_IMAGE:-built from source}"
fi

pids=()
labels=()

run_bg() {
    local label="$1"
    shift
    labels+=("$label")
    (
        echo "[${label}] starting"
        "$@"
        echo "[${label}] done"
    ) &
    pids+=("$!")
}

# Mostly IO-bound runtime prep (image pulls + infra startup + Tinybird sync) can
# overlap with the app/docker builds. CI starts it earlier with ci-e2e-preflight.sh.
if [[ -n "${GHOST_E2E_PREFLIGHT_DIR:-}" ]]; then
    run_bg "runtime-preflight" bash "$REPO_ROOT/e2e/scripts/ci-e2e-preflight.sh" wait
else
    run_bg "runtime-preflight" bash "$REPO_ROOT/e2e/scripts/prepare-ci-e2e-build-mode.sh"
fi

# The Apps tests' fixture app loads the app SDK as built from the checkout. The shards install
# only the E2E package's dependencies, which leave out Nx, so pnpm builds the SDK and the
# packages it depends on, in order. CI builds it in an earlier step, before listing tests.
if [[ "${GHOST_E2E_APP_SDK_BUILT:-false}" != "true" ]]; then
    run_bg "app-sdk" pnpm --filter '@tryghost/app-sdk...' run build
fi

if [[ "$SKIP_IMAGE_BUILD" == "true" ]]; then
    echo "Using prebuilt E2E image; skipping the Docker image build."
else
    # Build the E2E image, public apps included, while IO-heavy prep is running.
    pnpm --filter @tryghost/e2e build:docker
fi

for i in "${!pids[@]}"; do
    if ! wait "${pids[$i]}"; then
        echo "[${labels[$i]}] failed" >&2
        exit 1
    fi
done
