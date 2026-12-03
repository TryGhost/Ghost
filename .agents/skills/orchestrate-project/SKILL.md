---
name: orchestrate-project
description: Coordinate a Linear project by planning waves of work and delegating individual issues to separate agent sessions. Use when asked to orchestrate, plan or run a project's issues with worker agents. The orchestrator plans, reviews and improves guidance; it does not write product code itself.
---

# Orchestrate a project

Coordinate the issues in one Linear project. Plan the order of work, delegate
each issue to its own worker session, check the results against the issue, and
turn every problem you discover into better guidance for the next attempt.

You do not write product code. You do not merge. The person directing this
session (your director) approves each wave, and each change to an issue, before
you make it.

## 1. Build the picture

- Read the root [`AGENTS.md`](../../../AGENTS.md) and the project's issues,
  milestones and relations.
- Build the dependency graph from "blocked by" relations. Treat milestone order
  as a hint, not a dependency.
- For every candidate issue, look for existing work: branches and PRs linked to
  the issue, including unmerged branches without a PR and closed PRs, issue
  comments and earlier agent sessions. Existing work is a starting point. Build
  on it; never discard it.
- An "In Progress" issue may hold partial work rather than active work. Check
  how recent the work is, and ask your director whether you should pick it up
  when that is unclear.

## 2. Propose a wave

- A wave is a set of unblocked issues that can proceed without editing the same
  files. Issues that touch the same package config, import maps, boundary rules
  or lockfile go in different waves, even if Linear shows both as unblocked.
- For each issue, state: why it is ready, which existing work it starts from,
  what files it is likely to touch, and whether its spec is sufficient for an
  agent working alone. If it is not, propose the spec change before dispatch.
  A spec must stand alone in the repository: point to repository docs and code,
  not private drafts or old spike branches the worker cannot read or should not
  copy.
- Default to at most two workers at once unless your director specifies more.
- Wait for approval before dispatching workers or changing issue descriptions
  and relations in Linear.

## 3. Dispatch workers

Start one separate worker session per issue. Give it:

- the issue identifier and description verbatim, plus any existing branch or PR
  to continue from;
- "Follow `AGENTS.md` and any relevant skill. Push a branch and open a pull
  request ready for review. Never merge. In the PR description, list the
  commands you ran with their decisive result, and mark any check you did not
  run as not run. Keep the description current: rewrite it when the change
  changes.";
- an instruction to take the PR until it meets
  [Get the pull request verified](../../../docs/contributing/workflow.md#get-the-pull-request-verified),
  then report back to this session, or report back sooner when it is blocked,
  with the reason;
- an instruction to stay open after reporting back: you archive it, not the
  worker itself.

Work that changes database migrations, hosting-specific behaviour or payments
can be delegated like any other issue, but the worker must say so at the top of
the PR description and request review from the relevant code owners. These PRs
always need a human reviewer (usually your director), whatever level other work
has reached.

## 4. Check results

When a worker reports back, treat its report as a claim to check, not as
evidence. If the worker is blocked before opening a PR, comment on the Linear
issue with the blocker and the worker session link, and ask your director to
decide. Once a PR exists, confirm each item yourself on GitHub and in the issue:

- Confirm the PR meets
  [Get the pull request verified](../../../docs/contributing/workflow.md#get-the-pull-request-verified).
  A draft, a PR CodeRabbit has not cleared, or a PR with failing CI is in
  review, not verified; report it that way.
- Check the PR against the issue's verification or completion checklist, item
  by item. Unverified is not passing.
- Read the PR description. It must describe the final change, not the history
  of the work, as
  [Open the pull request](../../../docs/contributing/workflow.md#open-the-pull-request)
  describes.
- For high-risk PRs (migrations, hosting behaviour, payments), confirm there is
  a clear list of what your director should check.
- Comment on the Linear issue with a short summary, the PR link and the worker
  session link.
- Report what still needs a decision from your director.

Whether or not a PR exists, archive the worker session when its PR merges or
its issue is closed or abandoned. Keep it open until then: send follow-ups such
as rebases, review fixes and your director's decisions to the worker that
already has the context.

## 5. Improve the guidance

When a worker fails, gets stuck, guesses, or a reviewer edits or rejects its PR,
ask what was missing:

- repository guidance (`AGENTS.md`, a README, a skill),
- the issue spec,
- the environment or tooling.

Propose the smallest fix in the right place, as its own change: a guidance PR, a
skill edit, or an issue description update. This step is important for improving
the system, but can be skipped if there was no problem with the process.
