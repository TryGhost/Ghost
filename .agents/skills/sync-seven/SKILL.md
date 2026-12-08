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
3. **Record the starting point.** Note the SHA that `git rev-parse origin/seven`
   prints. It is `<old>` in the commands below: type it out each time, because
   a shell variable may not last from one command to the next. Do not fetch
   again after this step.
4. **Rebase in a temporary worktree**, on a detached HEAD, so the checkout you
   started in keeps its branch and files and no local `seven` branch is made or
   moved. If `../sync-seven` is left over from an earlier run, remove it first
   as step 8 does.

   ```bash
   git worktree add --detach ../sync-seven origin/seven
   cd ../sync-seven
   git rebase origin/main
   ```

   Keep the commits' order and messages. Do not squash, reword or add commits.
   Steps 5 to 7 run in that worktree: change into it in each command if your
   shell does not keep its directory.

5. **Resolve only the known conflicts.** In a rebase, `--ours` is `main` and
   `--theirs` is the `seven` commit being replayed.
   - `ghost/package.json`: `main` bumps `version` on every release. Take
     `main`'s file (`git checkout --ours ghost/package.json`), then set
     `version` back to the 7.x value in `git show <old>:ghost/package.json`.
   - `ghost/core/shared/labs.js`: `main` adds and removes flags next to the
     `admin7*` keys that `seven` moves from `PRIVATE_FEATURES` to
     `GA_FEATURES`. Keep `main`'s lines as they are, and keep `seven`'s move:
     its `admin7*` keys go after `main`'s in `GA_FEATURES` and are in no other
     list. No key may be in two lists.

   After resolving a file, `git add` it and run
   `GIT_EDITOR=true git rebase --continue`, which keeps the commit message
   without opening an editor.

   A commit whose change is now on `main` has nothing left to apply: drop it
   with `git rebase --skip`. Git drops an identical patch by itself.

   Any other conflict, including one in these two files that does not match
   its description, is not yours to resolve: stop.

6. **Install and test.** Run `pnpm bootstrap` in the new worktree. Then list
   the files `seven` changes with `git diff --name-only origin/main HEAD` and
   run, each once:
   - every test file in that list
   - for each other file under `ghost/core/`, the unit test at the same path
     under `ghost/test/unit/`, if there is one: `ghost/core/shared/labs.js`
     has `ghost/test/unit/shared/labs.test.js`

   A file with neither, such as `ghost/package.json`, needs no test. Pass
   Ghost Core test files to Nx in one command, with paths relative to
   `ghost/`:

   ```bash
   pnpm nx run ghost:test:unit test/unit/shared/labs.test.js
   ```

   Use `pnpm nx test:unit <project>` for another workspace, as
   [Run focused tests](../../../docs/contributing/testing.md#run-focused-tests)
   describes. If the install or a test fails, stop.

7. **Push with the lease.** First compare `git log --format=%s origin/main..HEAD`
   with `git log --format=%s origin/main..<old>`. They must show the same
   subjects in the same order, apart from commits you dropped in step 5. If
   they do not, stop. Then:

   ```bash
   git push --force-with-lease=seven:<old> origin HEAD:seven
   ```

   A rejected push means `seven` moved after step 3. Stop. Do not fetch and
   push again, and never push with `--force` or a lease without the SHA: the
   next run starts from the new `seven`.

8. **Clean up**, whether you pushed or stopped. Go back to the checkout you
   started in and run `git worktree remove --force ../sync-seven`.

## Report

End with a short report in your own output, and nowhere else:

- the outcome: synced, already current, or stopped, with the reason
- the old and new `seven` SHAs, and the `main` SHA it now sits on
- the commits carried, and any dropped because `main` already has the change
- the conflicts resolved, by file, or for a stop the commit and files that
  conflicted
- the tests run and their result
