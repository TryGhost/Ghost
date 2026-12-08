---
name: sync-seven
description: Rebase the `seven` branch, where Ghost 7 is assembled, onto `main` and push it with a lease. Use when asked to sync, update or rebase `seven`, or when a schedule names this skill.
---

# Sync seven

`seven` is `main` plus a few commits of its own. Syncing replays those commits
onto the latest `main` and replaces `origin/seven` with the result. A push to
`seven` starts CI and a build of the branch, so push once, at the end.

The only thing this skill pushes is `seven`, with the lease in step 7. Do not
push any other ref, open or edit a pull request, or comment anywhere. If a step
says stop, run `git rebase --abort` if a rebase is in progress, do not push,
clean up as step 8 says, and go to the [report](#report).

## Steps

1. **Fetch.** `git fetch origin main seven`.
2. **Check whether there is anything to do.** If
   `git merge-base --is-ancestor origin/main origin/seven` succeeds, stop:
   `seven` is already current.
3. **Record the starting point.** `OLD=$(git rev-parse origin/seven)`. The lease
   in step 7 uses it, so do not fetch again after this step.
4. **Rebase on a detached HEAD, in a worktree of its own**, so the checkout you
   started in keeps its branch and files. Another worktree may have a local
   `seven` checked out, so do not create or move one. Skip the first line if
   your session already runs in a worktree made for it.

   ```bash
   git worktree add --detach ../sync-seven origin/seven && cd ../sync-seven
   git switch --detach origin/seven
   git rebase origin/main
   ```

   Keep the commits' order and messages. Do not squash, reword or add commits.

5. **Resolve only the known conflicts.** In a rebase, `--ours` is `main` and
   `--theirs` is the `seven` commit being replayed.
   - `ghost/package.json`: `main` bumps `version` on every release. Take
     `main`'s file (`git checkout --ours ghost/package.json`), then set
     `version` back to the 7.x value from
     `git show "$OLD":ghost/package.json`.
   - `ghost/core/shared/labs.js`: `main` adds and removes flags next to the
     `admin7*` keys that `seven` moves from `PRIVATE_FEATURES` to
     `GA_FEATURES`. Keep every change from `main`, and keep `seven`'s move:
     those keys end up in `GA_FEATURES` only. No key may be in two lists.

   A commit whose change is now on `main` has nothing left to apply: drop it
   with `git rebase --skip`. Git drops an identical patch by itself.

   Any other conflict, including one in these two files that does not match
   its description, is not yours to resolve: stop.

6. **Install and test.** Run `pnpm bootstrap` in a worktree you just made. In
   an existing one, run `pnpm install` if
   `git diff --quiet "$OLD" HEAD -- pnpm-lock.yaml` fails. Then run the unit
   tests for the files `seven` changes, listed by
   `git diff --name-only origin/main HEAD`. For Ghost Core, pass the test files
   to Nx, with paths relative to `ghost/`:

   ```bash
   pnpm nx run ghost:test:unit test/unit/shared/labs.test.js
   ```

   Use `pnpm nx test:unit <project>` for another workspace, as
   [Run focused tests](../../../docs/contributing/testing.md#run-focused-tests)
   describes. If a test fails, stop.

7. **Push with the lease.** Check that `git log --oneline origin/main..HEAD`
   lists only `seven`'s own commits, then:

   ```bash
   git push --force-with-lease=seven:"$OLD" origin HEAD:seven
   ```

   A rejected push means `seven` moved after step 3. Stop. Do not fetch and
   push again, and never push with `--force` or a lease without the SHA: the
   next run starts from the new `seven`.

8. **Clean up.** Remove a worktree you made in step 4 with
   `git worktree remove`, whether you pushed or stopped.

## Report

End with a short report in your own output, and nowhere else:

- the outcome: synced, already current, or stopped, with the reason
- the old and new `seven` SHAs, and the `main` SHA it now sits on
- the commits carried, and any dropped because `main` already has the change
- the conflicts resolved, by file, or for a stop the commit and files that
  conflicted
- the tests run and their result
