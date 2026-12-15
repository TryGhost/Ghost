#!/usr/bin/env bash
set -euo pipefail

SHARD_INDEX="${E2E_SHARD_INDEX:-}"
SHARD_TOTAL="${E2E_SHARD_TOTAL:-}"
RETRIES="${E2E_RETRIES:-2}"
PROJECTS="${E2E_PLAYWRIGHT_PROJECTS:-main,analytics}"

if [[ -z "$SHARD_INDEX" || -z "$SHARD_TOTAL" ]]; then
    echo "Missing E2E_SHARD_INDEX or E2E_SHARD_TOTAL environment variables" >&2
    exit 1
fi

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/load-playwright-container-env.sh"

project_args=()
IFS=',' read -ra project_names <<< "$PROJECTS"
for project in "${project_names[@]}"; do
    project="${project//[[:space:]]/}"
    if [[ -n "$project" ]]; then
        project_args+=("--project=${project}")
    fi
done

if [[ ${#project_args[@]} -eq 0 ]]; then
    echo "No Playwright projects configured in E2E_PLAYWRIGHT_PROJECTS" >&2
    exit 1
fi

printf -v project_args_string '%q ' "${project_args[@]}"

# A planned test list (tools/scripts/ci/e2e-shards.ts) replaces Playwright's count-based --shard.
if [[ -n "${E2E_TEST_LIST:-}" ]]; then
    printf -v selection_args '%q ' "--test-list=${E2E_TEST_LIST}" --pass-with-no-tests
elif [[ -n "${E2E_TEST_FILES:-}" ]]; then
    # A fixed, space-separated set of test files, run as one shard
    read -ra test_files <<< "$E2E_TEST_FILES"
    printf -v selection_args '%q ' "${test_files[@]}"
else
    selection_args="--shard=${SHARD_INDEX}/${SHARD_TOTAL} "
fi

# Resolve $PLAYWRIGHT_IMAGE (runner image, or upstream fallback) before launching.
# Idempotent with the prepare step: whichever image is already local wins, so both
# steps converge on the same tag.
ensure_playwright_image

# Only dev mode runs pnpm in the container. The upstream fallback image runs Node 25+,
# which no longer bundles corepack.
pnpm_setup=":"
if [[ "${GHOST_E2E_MODE:-build}" != "build" ]]; then
    pnpm_setup="{ command -v corepack >/dev/null && corepack enable || npx --yes corepack@0.36.0 enable --install-directory /usr/local/bin pnpm; }"
fi

docker run --rm --network host --ipc host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "${WORKSPACE_PATH}:${WORKSPACE_PATH}" \
  -w "${WORKSPACE_PATH}/e2e" \
  -e CI=true \
  -e pnpm_config_enable_global_virtual_store=false \
  -e TEST_WORKERS_COUNT="${TEST_WORKERS_COUNT:-1}" \
  -e COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-ghost-dev}" \
  -e GHOST_E2E_MODE="${GHOST_E2E_MODE:-build}" \
  -e GHOST_E2E_IMAGE="${GHOST_E2E_IMAGE:-ghost-e2e:local}" \
  -e GHOST_E2E_GATEWAY_IMAGE="${GHOST_E2E_GATEWAY_IMAGE:-caddy:2-alpine}" \
  -e GHOST_E2E_ANALYTICS="${GHOST_E2E_ANALYTICS:-true}" \
  -e GHOST_E2E_AUTH_ENGINE="${GHOST_E2E_AUTH_ENGINE:-}" \
  "$PLAYWRIGHT_IMAGE" \
  bash -c "${pnpm_setup} && bash ./scripts/run-playwright-host.sh node_modules/.bin/playwright test ${project_args_string}${selection_args}--retries=${RETRIES}"
