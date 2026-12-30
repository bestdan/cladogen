---
created: 2026-12-30
status: accepted
convention: ../verification.md
---

# Block over a lost check only with a bug that CI can run

## Context

Mutants cover many small changes to `src`. The reviewer also looks for losses the mutants miss, including checks on tools and
data. In [a December 2026 trial](https://github.com/bestdan/cladogen/blob/4e3140aaccb263e3ee04539ef59683ec5173054c/dev_docs/designs/2026-12-26-check-tests-with-mutations/README.md#how-well-the-agent-worked),
fresh agents judged shuffled, unlabeled edits. Of 30 edits where the planted bugs and mutants had found no loss, they proved
a loss in 11. A reviewer's opinion alone leaves the two agents arguing and the owner to settle it.

## Decision

To block over a lost check, the reviewer supplies a bug patch that CI can apply to the pull request. CI runs the old and new
tests against it on the new `src`. The bug shows a loss when an old test fails and no new test does. If the old test needs to
be fitted to the new code, it must pass without the bug first. The author puts back the check.

## Consequences

- Good, because both agents can reproduce the difference and CI can settle whether the check was lost.
- Good, because a patch can show a loss in a tool or in data as well as in `src`.
- Bad, because a loss goes unseen if no mutant shows it and the agent finds no bug to prove it.
- Bad, because a real difference can still be immaterial. In the trial, two bugs changed only the case of a word in a fixture
  and wrongly blocked edits.

## Revisit when

- Reviews of ordinary changes repeatedly block over differences that callers cannot observe and documents do not promise.

## Confirmation

[`scripts/test-review-bugs.mjs`](../../scripts/test-review-bugs.mjs) runs the patches. Its
[tests](../../scripts/test-review-bugs.test.mjs) cover losses in code and tools, a check that the new tests still make, and old
tests fitted in their own copy.

## Alternatives

- **Let the agent block on its opinion.** Disagreements could last until the owner reads the tests and settles them.
