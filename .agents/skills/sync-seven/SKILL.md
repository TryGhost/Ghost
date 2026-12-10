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
says stop, run `git rebase --abort` in the temporary worktree if a rebase is in
progress there, do not push, clean up as step 8 says, and go to the
[report](#report).

## Steps

1. **Fetch.** `git fetch origin main seven`.
2. **Check whether there is anything to do.** Run
   `git merge-base --is-ancestor origin/main origin/seven`. If it exits 0,
   stop: `seven` is already current. Exit 1 means `seven` is behind: continue.
   Any other exit status is an error: stop.
3. **Record the starting point.** Note the two SHAs that
   `git rev-parse origin/seven origin/main` prints. The first is `<old>` in the
   commands below: type it out each time, because a shell variable may not last
   from one command to the next. The second is the `main` SHA for the report.
   Do not fetch again after this step.
4. **Rebase in a temporary worktree**, on a detached HEAD, so the checkout you
   started in keeps its branch and files and no local `seven` branch is made or
   moved. If `../sync-seven` is left over from an earlier run, remove it first
   as step 8 does. If its folder is gone but `git worktree list` still shows
   it, run `git worktree prune`.

   ```bash
   git worktree add --detach ../sync-seven origin/seven
   cd ../sync-seven
   git rebase origin/main
   ```

   Keep the commits' order and messages. Do not squash, reword or add commits.
   Steps 5 to 7 run in that worktree: change into it in each command if your
   shell does not keep its directory.

5. **Resolve only the known conflicts.** Each time the rebase pauses, list the
   conflicted files with `git diff --name-only --diff-filter=U`. A conflict in
   any file other than the two below is not yours to resolve: stop.

   Resolve those two with the commands below, run in the temporary worktree.
   Each writes the file from the three versions in the index, so it needs no
   editor: `:1:` is the common base, `:2:` is `main` and `:3:` is the `seven`
   commit being replayed. Run each block as one command: it ends at the first
   command that fails, and must exit 0.
   - `ghost/package.json`: `main` bumps `version` on every release. Keep
     `main`'s file with `seven`'s `version`:

     ```bash
     f=ghost/package.json &&
       git merge-file -p --theirs --object-id :2:$f :1:$f :3:$f > $f &&
       git diff HEAD -- $f | grep '^[+-][^+-]'
     ```

     The block must print two lines and no more: `main`'s `version` line
     removed, and the `version` line of `git show <old>:ghost/package.json`
     added.

   - `ghost/core/shared/labs.js`: `main` adds flags where `seven` moves its
     `admin7*` keys from `PRIVATE_FEATURES` to `GA_FEATURES`. Keep `main`'s
     lines as they are, then `seven`'s keys:

     ```bash
     f=ghost/core/shared/labs.js &&
       git merge-file -p --union --object-id :2:$f :1:$f :3:$f > $f &&
       grep -oE "^ +'[A-Za-z0-9_]+',$" $f | sort | uniq -d &&
       diff <(git diff HEAD -- $f | grep '^[+-][^+-]' | sort) \
         <(git show --format= REBASE_HEAD -- $f | grep '^[+-][^+-]' | sort)
     ```

     The block must print nothing: no flag is listed twice, and the file
     differs from `main`'s by the lines the replayed commit adds and removes.

   If a block exits with another status or prints anything else, the conflict
   is not the known one: stop. Otherwise `git add` the file and run
   `GIT_EDITOR=true git rebase --continue`, which keeps the commit message
   without opening an editor.

   A commit whose change is now on `main` has nothing left to apply: drop it
   with `git rebase --skip`. Git drops an identical patch by itself.

6. **Install and test.** Run `pnpm bootstrap` in the new worktree. It
   succeeded if it exits 0, whatever warnings it prints. Run nothing it
   suggests, such as approving packages. Then list the files `seven` changes
   with `git diff --name-only origin/main HEAD` and run, each once:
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

   The push prints a `Bypassed rule violations` notice listing the rules on
   `seven` that it bypassed, such as changes going through a pull request and
   no force-push. That is expected, whichever rules it lists. The push
   succeeded if it exits 0 and prints
   `+ <old>...<new> HEAD -> seven (forced update)`.

   A rejection that says `stale info` means `seven` moved after step 3: stop,
   and the next run starts from the new `seven`. A rejection that names a rule
   on the branch means the account running the skill may not bypass it: stop
   and report that. Do not fetch and push again, and never push with `--force`
   or a lease without the SHA.

8. **Clean up**, whether you pushed or stopped. Go back to the checkout you
   started in and run `git worktree remove --force ../sync-seven`.

## Report

End with a short report in your own output, and nowhere else:

- the outcome: synced, already current, or stopped, with the reason
- the old and new `seven` SHAs, and the `main` SHA it now sits on; for a stop,
  the old `seven` SHA and the `main` SHA the rebase targeted
- the commits carried, and any dropped because `main` already has the change
- the conflicts resolved, by file, or for a stop the commit and files that
  conflicted
- the tests run and their result
