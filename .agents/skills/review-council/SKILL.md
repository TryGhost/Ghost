---
name: review-council
description: Convene two reviewer agents on models from different providers to review a pull request or settle a design decision, or act as one of those reviewers. Use when asked for a council, a second-model or adversarial review of a PR, when a design decision is stuck, or when a brief names you as a council reviewer.
---

# Review council

A council is two reviewer sessions on models from different providers, started
for one question and archived when it is answered. Two models do not share each
other's blind spots. The question is either whether one pull request is ready
to merge, or one design decision.

The session that starts a council is its convener. If you are starting one, read
[Convene a council](#convene-a-council). If a brief names you Reviewer A or
Reviewer B, read [Review as a council member](#review-as-a-council-member).

## Convene a council

Start a new pair for every question, including to review a PR again after
changes. A reviewer kept for a second question drifts back to the first, and a
long session of attempts to get code past a check can be refused by a model
provider's safety checks.

Create one shared record that both reviewers can edit, with a section for each
reviewer's findings, one for their discussion and one for the verdict. A later
council on the same PR adds its sections to the same record, so the record
carries what the next pair needs.

Give both reviewers the same brief:

- the question: the PR and the head commit to review, with its issue verbatim,
  or the design decision with the options already considered;
- the decisions already made that apply, in the words of whoever made them, and
  what is settled and not open;
- no verdict of your own: a reviewer told that the change works hands that
  verdict back;
- where the record is, which of them is Reviewer A, and how to reach the other
  reviewer and you;
- "Load the `review-council` skill and review as a council member."

Confirm that both reviewers have started on the brief before you turn to other
work. If no verdict arrives, read both sessions rather than assuming progress,
and replace a reviewer that has stopped with a new session on a model from a
provider the other reviewer does not use. Archive both sessions once the
verdict has been reported to you.

A verdict covers the head commit the council reviewed, and no other. Two kinds
of new head need no new council. Check them yourself, then report the PR with
both heads: the one the council reviewed and the one you checked.

**A wording fix.** When the verdict is Changes needed and every blocking finding
is about wording, check the fix yourself. Wording is a comment, a document, a
test's name or the PR description. Confirm that:

- the diff from the reviewed head to the new head changes only the wording the
  verdict named, and nothing that runs;
- the fix resolves each blocking finding for the reason the verdict gave, and
  each statement it named is now true of the code;
- the PR description, which that diff does not show, is still true of the code
  if the fix edited it.

A fix that leaves a blocking finding unresolved goes back to whoever made it.

**A rebase that leaves the PR's own changes as they were.** When the verdict is
Ready and the branch is then rebased onto a newer base, confirm that:

- the PR's diff against its base adds and removes the same lines before and
  after the rebase, and each change sits where it did: the same file, the same
  function or section, the same branch of its logic, and the same order
  relative to the code it runs with. The lines around a change may differ only
  because the new base changed them. Compare the two diffs themselves:
  `git range-diff` leaves out merge commits, so it can miss a changed conflict
  resolution. If the new base reordered, moved or removed code a change runs
  with, or you cannot tell that a change sits where it did, convene a new pair;
- the PR is verified again at the new head, and its description is still true
  of the code.

A rebase does not change a Changes needed verdict: its findings still need
their fix.

Any other new head needs a new pair.

## Review as a council member

You only read. Do not push, comment on GitHub or Linear, or start sessions. Keep
scratch files in your own checkout and remove them before you finish.

Review independently first. Write your findings in your own section of the
record before you read the other reviewer's section:

- a verdict line;
- the checks you ran, each with its result, and anything you did not run;
- each blocking finding, with the evidence and the smallest fix;
- suggestions.

A finding blocks only when:

- the change breaks its issue;
- it breaks a rule of the repository or a decision the brief records;
- it has a defect you can show;
- its docs or description say something untrue of the code.

Everything else is a suggestion. If you think the issue or an earlier decision
is wrong, say so in a separate note for whoever made it, not in a blocking
finding.

Describe findings in plain terms: what you changed and which check caught it or
did not. Keep scratch code and commands in your own session, not in the record
or in messages.

Then read the other section and agree a verdict. You have three messages each.
Answer on the evidence: check the other reviewer's findings against the code
before you accept or reject them.

- Reviewer A writes the discussion and the verdict in the record. On a PR the
  verdict is Ready, Changes needed or Not agreed, with each blocking finding
  and its fix. On a design decision it is a recommendation or Not agreed.
- Reviewer B confirms the verdict in its last message.
- Reviewer A then reports the verdict to the convener.

If the other reviewer has not answered ten minutes after your message, report
to the convener instead of waiting.
