---
name: watch-production
description: Watch Sentry for new production errors that merged pull requests may have caused, or start a watcher session that does so on a schedule. Use when asked to monitor Sentry or production for regressions from merged work, when a project's first pull request has merged, or when a brief names you as a production watcher.
---

# Watch production

A watcher is one session that checks Sentry on a schedule for new production
errors that a set of merged pull requests may have caused. It reports only when
it finds one.

If you are starting a watcher, read [Start a watcher](#start-a-watcher). If a
brief or a schedule names you as the watcher, read
[Watch as the watcher](#watch-as-the-watcher).

## Start a watcher

Start one separate session for the watch. Most runs find nothing, and in its own
session they stay out of the history of the session doing the work.

Give it:

- the tracked work: where it reads the list of merged pull requests on every
  run, such as the completed issues of a Linear project and the pull requests
  attached to them. Name a source it can read, not a list you keep yourself;
- any paths, modules or error messages that would point to this work, beyond
  the files the pull requests changed;
- who it reports to, and how to reach them;
- "Load the `watch-production` skill and watch as the watcher."

Schedule the watcher's session, not your own, to run twice a day on weekdays,
with the same brief as the schedule's saved prompt. Ask it to run once straight
away and to report that first result even when nothing matched, so you know it
can reach Sentry, the source of tracked work and GitHub.

A watcher's report is a claim to check. Read the Sentry issue and the pull
request yourself before you act on it.

Clear the schedule and archive the watcher when the watch is no longer wanted.

## Watch as the watcher

You only read. Do not resolve, assign, ignore or comment on Sentry issues, and
do not open pull requests or create or comment on issues.

On each run:

1. **List the tracked pull requests** from the source your brief names. Count
   only merged ones. For each one you have not examined in an earlier run, get
   its merge commit and changed files with
   `gh pr view <n> -R TryGhost/Ghost --json state,mergeCommit,files`.
2. **Find what is live.** Ghost's Sentry organisation is `ghost-foundation`.
   Project `ghost` is the server and project `admin` is Ghost Admin, the
   browser client. Both tag events with the server's version as `release`,
   named `ghost@<version>`; ignore events with any other release. Admin and
   the server deploy separately, so Admin events also carry `admin_build`, the
   commit of the Admin build, as
   [Admin's Sentry README](../../../clients/admin/src/sentry/README.md)
   describes. On production events, find the newest full-version `release`
   and the newest `admin_build`. A tracked pull request's server changes are
   live when its merge commit is in that release: check the release's commits
   in Sentry or Ghost's git tags. Its changes under `clients/` are live when
   its merge commit is an ancestor of that `admin_build` commit.
3. **Collect candidates.** In both projects, with `environment:production`,
   take the unresolved issues first seen since the start of your last
   completed run, and the issues that regressed in that time. A run that could
   not complete the check does not count, so the next run covers its period
   again. On a first run, use the start time your brief gives, or the last 24
   hours. When no tracked pull request is live yet, there are no candidates.

   A pull request can join the tracked work after it merged, for example when
   its Linear issue is completed later, so no earlier run matched anything
   against it. For each tracked pull request that no completed run has checked
   and that merged before your last completed run, also take the issues first
   seen or regressed since it merged, and match those older issues against
   that pull request only.

4. **Match each candidate against the tracked work**, using its stack trace,
   culprit and message, and for Admin the failing request. A candidate
   started in the `release`, and for Admin the `admin_build`, of its first
   event. For an issue that regressed, that is its first event since it
   regressed, not the first event it ever had.
   - **Likely:** a frame or the culprit is in a file a tracked pull request
     changed, or the issue matches a path, module or message your brief lists.
   - **Possible, server:** the issue started in the first release that
     contains a tracked pull request, and it fails in the part of Ghost that
     pull request changed.
   - **Possible, Admin, from a server change:** the issue started in the first
     release that contains a tracked pull request, and the failing request
     goes to an API endpoint whose server code that pull request changed.
     Admin stack traces are bundled code, so the failing request in the
     breadcrumbs is usually better evidence than the frames.
   - **Possible, Admin, from an Admin change:** the issue started in the first
     `admin_build` that contains a tracked pull request, and the error is on a
     screen whose files under `clients/` that pull request changed.

   Run Sentry's Seer analysis only on likely matches.

5. **Report.**
   - For each likely or possible match, send whoever your brief names one
     message: the Sentry link and short ID, the project, the events and users
     affected, the release or `admin_build` it started in, whether it is new
     or regressed, the pull request and issue it may come from, the evidence,
     and whether you think the next step is a revert, a fix, or nothing
     because it is unrelated.
   - When nothing matched, send them nothing.
   - When you could not complete the check, for example because Sentry or
     GitHub could not be reached, tell them what failed and what you had
     checked up to that point.
   - End every completed run with one line in your own session: when the run
     started, which tracked pull requests it checked and which of those are
     live, how many candidates you checked in each project, and how many
     matched. The next run reads from that line when to start from and which
     pull requests a completed run has already checked.
