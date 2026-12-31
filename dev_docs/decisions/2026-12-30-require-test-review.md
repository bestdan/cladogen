---
created: 2026-12-30
status: accepted
convention: ../verification.md
---

# Require test review, and judge it by its blocks

## Context

`test-review` was to become a required check only if at least four of five real pull requests were ready no more than 10 minutes later
than without it. The [first round](../research/2026-12-30-test-review-trial.md) missed that. The
[second](../research/2026-12-30-test-review-second-round.md) stopped after two pull requests, because both missed it.

That rule counted the time spent on fixing real problems as delay. A late block always means a fix, new checks and another review, which
do not fit in 10 minutes. So a block that came late counted against the check even when it was right. On the last commits of the second
round, where it blocked nothing, it added about 3 to 9 minutes.

## Decision

The owner requires `test-review` now and replaces the 10-minute rule. **This was decided after the results were seen, and after the
old rule had failed twice.** The new rule covers the next five pull requests that change tests, counted from this decision:

- **Speed:** when it blocks nothing, it adds no more than 10 minutes. If it blocked a pull request earlier, measure the last commit.
  Count the time that anything else spends waiting for the test reviewer.
- **Accuracy:** every block is right, and is fixed without the owner.
- **Consistency:** count how often it finds something late that an earlier review of the same pull request should have caught. This has
  no limit.

Other work carries on meanwhile. A new dated record will hold the results.

## Consequences

- Good, because a weakened test can no longer merge while the review of it is red. The review found one in PR #119 and one in PR #132
  after co-review had passed.
- Bad, because a late block still cost about 20 minutes each time in the second round, and the new rule sets no limit on that.
- Bad, because the threads that own the pull requests say whether a block was right. Nothing independent checks that.
- Bad, because a pull request that needs a review cannot merge while the reviewing agent cannot run.

## Revisit when

- Two of the five break the speed or accuracy rule. The owner then decides whether to switch the check off, by deleting
  `.github/test-review.md` from `main`.

## Confirmation

The ruleset of `main` requires the check, with GitHub Actions as its source. Nothing checks the new rule by itself.

## Alternatives

- **Keep the check optional and time five more.** The same rule would again count each late block as a miss, even a right one.
