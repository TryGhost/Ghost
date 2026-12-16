# Workflows

How we write GitHub Actions workflows safely. Follow these when adding or editing anything in this directory.

## Token permissions

- **Every workflow declares a top-level `permissions:` block, defaulting to `contents: read`.** This is the floor. A compromised dependency or action in a build/test job cannot push code, publish packages, or comment on issues.
- **Escalate at the job level, never the top level.** A job-level `permissions:` block fully replaces the default for that job, so grant the extra scope only to the specific job that needs it:
  - posts a PR comment → `pull-requests: write`
  - publishes packages → `packages: write`
  - pushes commits / creates releases → `contents: write`
  - authenticates via OIDC → `id-token: write`
- **New jobs start with no extra scope.** Because the default is read-only, an under-scoped job fails loudly rather than running over-privileged. Add only the scope that fails.
- **Prefer a PAT, deploy key, or OIDC over widening `GITHUB_TOKEN`.** Cross-repo dispatch and releases use dedicated credentials, so those jobs keep `contents: read`.

`permissions:` scopes the `GITHUB_TOKEN` only. It does not protect secrets and does not prevent code from running — it caps the damage of a stolen token, it does not make a job safe.

## Untrusted input

- **Use `pull_request`, not `pull_request_target`.** Fork PRs then run with a read-only token and no access to secrets. Only use `pull_request_target` when you fully control what it runs, and never check out and execute untrusted code under it.
- **Never interpolate `${{ github.event.* }}` into a `run:` block.** PR titles, branch names, and bodies are attacker-controlled and lead to shell injection. Pass them through `env:` and reference the variable instead:

  ```yaml
  # Bad — injectable
  run: echo "${{ github.event.pull_request.title }}"

  # Good
  env:
    PR_TITLE: ${{ github.event.pull_request.title }}
  run: echo "$PR_TITLE"
  ```

## Secrets

- Expose a secret only to the job that uses it. Do not make secrets available to jobs that run untrusted code.
- **Never pass a secret to a local action (`uses: ./...`) on a `pull_request` run.** A `pull_request` run executes the merge commit (`GITHUB_REF` is `refs/pull/N/merge`), so the workflow file and every local action it calls are PR-authored — an input you pass is an input the PR reads. A guard _inside_ the action is too late; the secret is already an input. Gate it at the caller:

  ```yaml
  # Bad — the PR controls .github/actions/foo/action.yml
  github-token: ${{ secrets.SOME_PAT }}

  # Good — push runs publish, PR runs get an empty string
  github-token: ${{ github.event_name != 'pull_request' && secrets.SOME_PAT || '' }}
  ```

  Fork PRs get no secrets, so this bites on same-repo branches — and there it is damage control rather than a boundary, since anyone who can push a branch can also edit the workflow. What it does buy is that a compromised dependency or third-party action in that job never sees the secret.

- **A secret is exposed to its whole job, not just its step.** Steps share a runner, so PR-authored code running earlier in the job — a repo script, a build, a lifecycle hook — can shadow a binary on `$GITHUB_PATH` or write `$GITHUB_ENV` and capture the secret from a later step. If a job checks out PR code, keep secrets out of it entirely and do the privileged work in a separate job with no checkout.
- **Nx cache exception:** `NX_CLOUD_ACCESS_TOKEN` may be exposed to push runs and
  pull requests whose head repository matches the current repository. This
  deliberately trusts same-repository PR code with cache access; fork PRs receive
  no token. Keep this exception limited to Nx cache credentials.
- **Nx Cloud kill switch:** setting the `NX_CLOUD_WORKERS` repository variable to
  `false` turns off Nx Cloud entirely, for an outage or a security incident.
  CI moves tasks from Nx Cloud workers back to GitHub runners, sets
  `NX_NO_CLOUD=true` so no job reads or writes the remote cache, withholds
  `NX_CLOUD_ACCESS_TOKEN` and skips `nx start-ci-run`. In `ci.yml`, give a new
  job the token through `needs.job_setup.outputs.use_nx_cloud`; any other
  workflow that holds the token must check the variable itself. Delete the
  variable to turn Nx Cloud back on.
- Prefer OIDC (`id-token: write`) over long-lived stored secrets where the provider supports it.

## Supply chain

- **Pin every third-party action to a full commit SHA**, with the version as a trailing comment:

  ```yaml
  uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  ```

  A tag or branch ref can be re-pointed at malicious code; a SHA cannot.

- Install with a frozen lockfile (`pnpm install --frozen-lockfile`).

## Checklist for a new workflow

1. Top-level `permissions: { contents: read }`.
2. Job-level overrides only where a job needs more.
3. Trigger is `pull_request` unless `pull_request_target` is genuinely required and safe.
4. No `${{ github.event.* }}` inside `run:`.
5. Third-party actions pinned to SHAs.
6. Secrets scoped to the jobs that use them, and never passed to a local action on a `pull_request` run.
7. No job both checks out PR code and holds a secret.

## PR preview boundary

The preview dispatch workflow reads GitHub metadata only; it never checks out PR
code. Ghost-Moya resolves the image digest, confirms it was built from the PR head,
and builds the preview adapter image and runs
smoke tests on a separate runner with no deployment secrets or OIDC. Publishing
imports image data without running it, and deployment pins the registry digest.
Inherited base-image ONBUILD instructions and adapter validation are PR code too.

## PR preview labels

Either `preview` or `preview:<profile>` enables a preview. A profile label selects
its seed dataset and takes precedence when both forms are present; `preview` alone
uses the default. Only one profile label is allowed at a time.

Removing the last preview label or closing the PR tears down the preview. Changing
the selected profile reseeds its database, discarding any changes made on the site.

Each push to a labelled PR refreshes its preview once CI has published the new
image: the Pro CD dispatch tells Ghost-Moya whether the PR has a preview. A refresh
keeps the database. A failed build leaves the last good deployment running, and a
reopened PR redeploys from its reopen CI run. Fork PRs cannot have previews because
their images are not published to GHCR.

Ghost-Moya re-reads the PR's state, labels and head before changing anything, so a
delayed or superseded request deploys the current head or nothing at all. GitHub
deployments record the commit that was actually deployed.

## E2E tests

`e2e-tests.yml` is a reusable workflow that holds the E2E shards, the
merged Playwright report and the shard timings. The suite has three legs: the
main shards, the analytics shard and the Better Auth shard.

`ci.yml` calls it with the image that run built. A tag runs every leg and a push
to a branch runs none. A pull request runs only the legs its changed files call
for:

| Leg         | Runs when a pull request changes                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| Main        | The lockfile, `pnpm-workspace.yaml`, `.npmrc`, `Dockerfile.production`, `.dockerignore` or a `vite.config.*` |
| Analytics   | The Tinybird data files, the tracker script, the Tinybird and stats services, or the analytics Docker setup  |
| Better Auth | `ghost/core/server/auth/`, the Better Auth wiring or `clients/admin/src/auth/`                               |

A change to `e2e/` or to `e2e-tests.yml` runs every leg. So does the `e2e-tests`
label: add it and push, or add it and re-run the workflow. Every pull request
that changes code still builds the production image and boots it.

`e2e-scheduled.yml` calls it once a day for the newest commit on `main`. It tests
the `ghost-e2e` image CI published for that commit and builds one when there is
none. Playwright retries a failing test twice, so a run fails only when a test
fails on every attempt. A failed scheduled run posts the run link, the failing
specs and the failed jobs to Slack through `SLACK_WEBHOOK_URL`, and every run
records shard timings.

Run it by hand for `main`, or for the head of another branch:

```sh
gh workflow run e2e-scheduled.yml
gh workflow run e2e-scheduled.yml --ref <branch>
```

A manual run posts to Slack only with `-f alert=true`, and only a run on `main`
records shard timings.

While Ghost 7 is in development, the daily run also starts a run on the `seven`
branch with `alert` on, because a schedule only runs on the default branch. That
run builds its own image, tests the head of `seven` and posts to Slack when it
fails. If the run cannot be started, the daily run on `main` fails and posts to
Slack. This goes when `seven` is merged into `main` for 7.0.

## Documentation changes

Changes confined to documentation skip the full code and E2E jobs. Mixed runtime
changes retain their normal checks.

## Legacy service inventory changes

Boot never reads `ghost/core/server/services/legacy-service-inventory.yaml`, so a
change confined to it skips the acceptance, legacy and E2E jobs. Lint decides
which services to check from it, so it still runs lint and the affected unit
tests and type checks.

It also runs two required jobs:

- **Validate service inventory** runs the metadata tests without Ghost runtime
  setup or workspace builds. It also runs when its test or configuration changes.
- **Check legacy services** runs on pull requests. It fails when the branch adds
  a legacy service, or defers dependency checks for one, compared with the
  commit it forked from.

Run both locally with:

```sh
pnpm --filter ghost exec vitest run --config vitest.config.inventory.ts
pnpm lint:legacy-services
```

`pnpm lint:legacy-services` compares with `origin/main` and fails if that branch
has not been fetched. `pnpm lint` does not run it, because a checkout does not
always have its base branch.
