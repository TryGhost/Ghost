#!/usr/bin/env bash
set -euo pipefail

# `start` runs the build-mode runtime preflight (and an optional image pull) detached, so
# the image pulls and infra startup overlap the job's Node setup. `wait` blocks on it.
# Actions keeps a step's background processes running until the job ends.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE_DIR="${GHOST_E2E_PREFLIGHT_DIR:-${RUNNER_TEMP:-/tmp}/e2e-preflight}"
WAIT_TIMEOUT_SECONDS="${GHOST_E2E_PREFLIGHT_TIMEOUT:-900}"

start() {
    rm -rf "$STATE_DIR"
    mkdir -p "$STATE_DIR"

    # A detached process outlives this step, so it must not write to this step's GITHUB_ENV.
    # Tinybird sync runs in `wait`, on the job's Node.
    nohup env -u GITHUB_ENV -u GITHUB_OUTPUT GHOST_E2E_TINYBIRD_SYNC=false \
        bash -c 'bash "$1"; echo "$?" > "$2/preflight.status"' _ \
        "$SCRIPT_DIR/prepare-ci-e2e-build-mode.sh" "$STATE_DIR" \
        > "$STATE_DIR/preflight.log" 2>&1 < /dev/null &
    echo "$!" > "$STATE_DIR/preflight.pid"

    # Best effort: the load step stays authoritative and joins an in-flight pull.
    if [[ -n "${GHOST_E2E_PREPULL_IMAGE:-}" ]]; then
        nohup docker pull --quiet "$GHOST_E2E_PREPULL_IMAGE" > "$STATE_DIR/prepull.log" 2>&1 < /dev/null &
    fi

    if [[ -n "${GITHUB_ENV:-}" ]]; then
        echo "GHOST_E2E_PREFLIGHT_DIR=${STATE_DIR}" >> "$GITHUB_ENV"
    fi
    echo "Started E2E runtime preflight; log at ${STATE_DIR}/preflight.log"
}

wait_for_preflight() {
    local waited=0 pid
    pid="$(< "$STATE_DIR/preflight.pid")"
    while [[ ! -s "$STATE_DIR/preflight.status" ]]; do
        if ! kill -0 "$pid" 2>/dev/null && [[ ! -s "$STATE_DIR/preflight.status" ]]; then
            cat "$STATE_DIR/preflight.log" || true
            echo "E2E runtime preflight exited without a status" >&2
            return 1
        fi
        if (( waited >= WAIT_TIMEOUT_SECONDS )); then
            cat "$STATE_DIR/preflight.log" || true
            echo "E2E runtime preflight did not finish within ${WAIT_TIMEOUT_SECONDS}s" >&2
            return 1
        fi
        sleep 1
        waited=$((waited + 1))
    done

    cat "$STATE_DIR/preflight.log"
    local status
    status="$(< "$STATE_DIR/preflight.status")"
    if [[ "$status" != "0" ]]; then
        echo "E2E runtime preflight failed with exit code ${status}" >&2
        return 1
    fi

    if [[ "${GHOST_E2E_ANALYTICS:-true}" == "true" ]]; then
        node "$SCRIPT_DIR/sync-tinybird-state.mjs"
    fi

    # Records the resolved runner image for the run step
    source "$SCRIPT_DIR/load-playwright-container-env.sh"
    ensure_playwright_image
}

case "${1:-}" in
    start) start ;;
    wait) wait_for_preflight ;;
    *)
        echo "Usage: $0 start|wait" >&2
        exit 1
        ;;
esac
