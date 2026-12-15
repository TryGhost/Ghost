# Contribution workflow

This guide covers the path from a working development environment to a reviewed
pull request. Use the [development setup](development-setup.md) first if Ghost is
not already running locally.

## Choose work

Issues labelled
[good first issue](https://github.com/TryGhost/Ghost/labels/good%20first%20issue)
are intended to be approachable first contributions. The broader
[help wanted](https://github.com/TryGhost/Ghost/labels/help%20wanted) list contains
other contributions the project would welcome.

Discuss new features and substantial product or architectural changes in the
[Ghost Forum](https://forum.ghost.org/) before implementing them. A focused bug
fix or agreed improvement can usually proceed directly.

## Start from current `main`

Update the canonical checkout, then create a descriptive branch:

```bash
git fetch origin
git switch main
git pull --ff-only origin main
pnpm bootstrap

git switch -c concise-change-name
```

Keep unrelated changes on separate branches and in separate pull requests. If a
larger effort needs a shared or release branch, agree that with the maintainers
first; ordinary pull requests target `main`.

## Generate an internal package

Run `pnpm gx generate package <name>` to scaffold a private TypeScript package
from the repository template. `pnpm gx --help` lists developer commands; the
[Ghost Dev Tools README](../../tools/gx/README.md) explains options and verification.

## Generate a Ghost Core service

Run `pnpm gx generate service <name>` to scaffold a boot-owned TypeScript
service and its starter test. The command prints the remaining steps; the
[services guide](../../ghost/core/server/services/README.md#creating-a-service)
explains them.

## Make and validate the change

Add or update automated tests when behavior changes. Run the most focused checks
for the code you touched, following the README beside that workspace. Before
handing off a change, use the repository's one-stop formatting, lint, and test
command:

```bash
pnpm check
```

`pnpm check` runs `pnpm format:check`, `pnpm lint`, and then `pnpm test`. It does
not include app acceptance suites or the browser E2E suite, so run them separately
when the affected area requires it. CI uses the Nx affected graph and path
filters to select the relevant lint, unit, integration, acceptance and build
jobs for a pull request. The browser E2E suite runs daily against `main`, and
on a pull request only for the changes listed in the
[workflows README](../../.github/workflows/README.md#e2e-tests) or with the
`e2e-tests` label.

## Formatting

Source formatting is owned by [Oxfmt](https://oxc.rs/docs/guide/usage/formatter),
configured in the root `.oxfmtrc.json`: Oxfmt defaults plus single quotes, with
embedded-language formatting disabled so string contents are never rewritten.
CI rejects unformatted code, and the pre-commit hook formats staged files
automatically, so there is usually nothing to do. To format manually:

```bash
pnpm format path/to/file.ts
```

`pnpm format` with no arguments formats the whole repository, and
`pnpm format:check` reports without writing. Do not add per-package formatter
configuration; the root config is the only one.

The one-time repository reformat is listed in `.git-blame-ignore-revs`. GitHub's
blame view skips it automatically, and `pnpm bootstrap` configures local Git to use
the file. For an existing checkout, rerun `pnpm bootstrap` or run once:

```bash
git config --local blame.ignoreRevsFile .git-blame-ignore-revs
```

## Record package release intent

Changes that affect a publishable `@tryghost/*` package under `koenig/`,
`packages/` or `contracts/`, including changes to catalog entries consumed by that package, need
a changeset so the package receives an appropriate version and changelog entry:

```bash
pnpm change
```

Choose patch, minor, or major according to the package's public compatibility
impact. The summary becomes the changelog entry, so describe the result for the
package's consumers.

A package `README.md` is included when the package is published, so changing it
requires a release. Repository-only Markdown such as `AGENTS.md`,
changelogs, and files under a package's `docs/` directory does not.

If a changed publishable package genuinely requires no release—for example, a
test-only or internal tooling change—record that explicitly:

```bash
pnpm change --bump none
```

Use `pnpm change status` to inspect pending release intent. CI rejects changes
that affect publishable packages without a covering changeset. Changes that do
not affect a publishable package do not need one.

## Commit Messages

Follow the canonical [commit message guidelines](../../.github/CONTRIBUTING.md#commit-messages).

## Publish the branch

Everyone can clone, run, and modify the canonical repository without a fork. The
publication step depends on whether you can push branches to `TryGhost/Ghost`.

### Maintainers

Push the current branch directly:

```bash
git push -u origin HEAD
gh pr create --base main
```

### External contributors

Create a fork when the change is ready to publish. With the GitHub CLI, the fork
can be created from the existing canonical checkout and added as a separate
remote:

```bash
gh repo fork --remote --remote-name fork
git push -u fork HEAD
gh pr create --repo TryGhost/Ghost --base main
```

The equivalent GitHub web or desktop flow is also fine. Tooling or a coding agent
may perform these steps on your behalf; check the proposed remote, branch, and
pull request before authorizing a push.

## Open the pull request

Target `main` unless a maintainer has asked for another base branch. The pull
request should explain:

- why the change is needed;
- what behavior or contract changes;
- how it was tested;
- any compatibility, release, migration, or rollout considerations.

Link the issue when one exists and include screenshots for visible UI changes.

The description describes the change as it is now, not how it got there. When
later commits change the approach, rewrite the description rather than
appending to it. Keep it proportionate to the change: for testing, give each
command with its decisive result in a line or two, not full logs. Cite only
files in the repository.

A draft pull request is fine for unfinished or experimental work, but it cannot
be verified: CodeRabbit, the automated reviewer, does not review drafts
automatically, and a draft is never verified even if you ask it for a review.
Mark it ready for review when you want it verified.

## Get the pull request verified

A pull request is verified, and ready for a maintainer to review, when:

- it is marked ready for review. A draft is never verified;
- CodeRabbit has reviewed the latest commit and has no unresolved comments;
- CodeRabbit's pre-merge checks, listed in its summary comment, show no
  failures. A failed check is not a review thread, so it does not appear among
  unresolved comments;
- CI passes on the latest commit. Skipped jobs are expected when they are not
  relevant to the changed paths;
- the description matches the latest commit and says how the change was
  tested.

Address every CodeRabbit comment. Either fix it with a new commit, or reply
explaining why you are not changing the code. Then resolve the conversation.

Fix every failed pre-merge check with a new commit. A reply does not change a
check's result: it stays failed until the checks run again, after a new commit
or a `@coderabbitai run pre-merge checks` comment, and that run finds it
resolved. If you think a check is wrong, explain why in a pull request comment
and ask a maintainer. Only a maintainer may ignore a failed check, using the
Ignore checkbox in CodeRabbit's summary comment; ignored checks are tagged
**[IGNORED]** and no longer count as failures.

CodeRabbit usually reviews new pushes itself, but it can pause automatic
reviews on a pull request after several reviewed commits. If no review starts
after a push, comment `@coderabbitai review`.

Coding agents follow the same steps. They may open drafts, but they report a
pull request as verified only when it meets every condition above, and they
never merge.

Keep the branch current if requested and respond to maintainer review with new
commits. CI must pass before merge.
