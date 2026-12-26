#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/load-playwright-container-env.sh"
GATEWAY_IMAGE="${GHOST_E2E_GATEWAY_IMAGE:-caddy:2-alpine}"
ANALYTICS_ENABLED="${GHOST_E2E_ANALYTICS:-true}"

echo "Preparing E2E build-mode runtime"
echo "Playwright image: ${PLAYWRIGHT_IMAGE}"
echo "Gateway image: ${GATEWAY_IMAGE}"
echo "Analytics enabled: ${ANALYTICS_ENABLED}"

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

run_bg "pull-gateway-image" docker pull "$GATEWAY_IMAGE"
# An unpinned catalog entry leaves the runner image to the step after install
if [[ "$PLAYWRIGHT_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    run_bg "pull-playwright-image" ensure_playwright_image
else
    echo "Playwright version '${PLAYWRIGHT_VERSION}' is not exact; skipping the image pull"
fi
run_bg "start-infra" env GHOST_E2E_MODE=build GHOST_E2E_ANALYTICS="$ANALYTICS_ENABLED" bash "$REPO_ROOT/e2e/scripts/infra-up.sh"

for i in "${!pids[@]}"; do
    if ! wait "${pids[$i]}"; then
        echo "[${labels[$i]}] failed" >&2
        exit 1
    fi
done

if [[ "$ANALYTICS_ENABLED" == "true" && "${GHOST_E2E_TINYBIRD_SYNC:-true}" == "true" ]]; then
    node "$REPO_ROOT/e2e/scripts/sync-tinybird-state.mjs"
fi
