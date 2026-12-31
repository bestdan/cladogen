---
created: 2026-12-30
question: "Did two fixes bring test review within 10 minutes, and were its blocks right?"
feeds: ../decisions/2026-12-30-require-test-review.md
---

# Timing test review again after two fixes

## Question

The [first round](2026-12-30-test-review-trial.md) missed its rule. After two fixes, are real changes to tests ready no more than 10
minutes later with `test-review`, and does it block the right changes?

## Method

The rule and the meaning of [ready later](2026-12-30-test-review-trial.md#what-ready-later-means) are those of the first round. Both fixes
had merged before this round. [workflow-skills #2268](https://github.com/bestdan/workflow-skills/pull/2268) starts the test review
beside the code review, and [PR #123](https://github.com/bestdan/cladogen/pull/123) tells the reviewer which tests it need not run.

**The round stopped after two of its five pull requests.** The rule allowed one miss, and both missed. So this is not a sample of five.

The times come from GitHub's check runs, commit statuses and comments. The blocks do not. Here only the reviews that passed were posted,
so GitHub shows the fixes and not the reviews that asked for them. **What each block said, and that it was right, comes from the agent
threads that own the pull requests. Nobody independent checked that.** Their logs are not saved in this repository.

## Findings

| Pull request                                            | Ready later                      | Blocks | Reported right | Cleared without the owner |
| ------------------------------------------------------- | -------------------------------- | ------ | -------------- | ------------------------- |
| [PR #132](https://github.com/bestdan/cladogen/pull/132) | About 20 min. This missed        | 1      | 1              | 1                         |
| [PR #136](https://github.com/bestdan/cladogen/pull/136) | At least 20 min. This missed too | 3      | 3              | 3                         |

### When each was ready

All times are UTC on December 30, 2026.

| Pull request | Ready without it, at the earliest and latest | Ready with it | Ready later                |
| ------------ | -------------------------------------------- | ------------- | -------------------------- |
| PR #132      | 18:36:48 to 18:37:02                         | 18:57:03      | 20 min 1 s to 20 min 15 s  |
| PR #136      | 23:17:45 to 23:18:10                         | 23:38:28      | 20 min 18 s to 20 min 43 s |

**PR #132.** Co-review passed on `1dd7182` at 18:32:59, and the description was edited a second later. The range is from the end of
the checks before that edit to the end of those that it started. The thread first estimated a delay of 25 to 30 minutes. About 8 of
these minutes went on crashes of Node that the thread did not trace to the change.

**PR #136.** Co-review's pass was carried to `f7ec3f1` at 23:09:04, and the range covers two sets of checks on that commit. The figure
leaves out earlier waits. The thread's log shows that in rounds 2 and 3 it had fixes for the code review ready, and held them until the
test reviewer had finished with the same checkout.

### On the last commit, where nothing was blocked

| Pull request | Everything else done | `test-review` passed | Added                    |
| ------------ | -------------------- | -------------------- | ------------------------ |
| PR #132      | 18:53:42             | 18:57:03             | 3 min 21 s               |
| PR #136      | 23:29:29 to 23:35:40 | 23:38:28             | 2 min 48 s to 8 min 59 s |

On PR #136 the other checks ended at 23:29:29 and co-review passed at 23:35:40. The thread's log says that co-review could not grade its
findings until the test reviewer had finished with the checkout. So part of that wait also belongs to the test review.

### What it blocked

**PR #132, round 3.** A random test had been weakened. It caught two realistic bugs on only 7 and 8 of 10 seeds, instead of all 10. The
author [restored it](https://github.com/bestdan/cladogen/commit/402edb95197e7bc4d61c9d185ee6d76069e685ca).

**PR #136:**

- **Round 1:** most orders in a random test now had an update, which crowded out sessions that never make one. The author
  [put those back](https://github.com/bestdan/cladogen/commit/9e7c435) with fixes from the code review.
- **Round 2:** a sentence in `dev_docs/read-failures.md` about when to drop a cached binding was out of date. The author
  [added the exception below it](https://github.com/bestdan/cladogen/commit/bd76a26).
- **The final review, after round 3:** the same sentence still stated the old rule. The author
  [reworded the rule itself](https://github.com/bestdan/cladogen/commit/6d163de58f536506aeb29a830977b272b6c6437b). This block made the
  pull request late.

### What it found late

Each pull request had one block that an earlier review of it should have caught.

- **PR #132:** the weakness was there from the first commit. The thread reports that the round 1 review saw it and dismissed it without
  trying a bug aimed at it, and that the round 2 review did not try the two bugs that mattered.
- **PR #136:** the sentence was there in round 3. That review called it a close call and let it pass.

[PR #134](https://github.com/bestdan/cladogen/pull/134) changed the review's rules between PRs #132 and #136. **It did not show that the
new rules are better.** Fresh reviewers found the loss in PR #132 with the new rules, and also in all three tries with the old ones.

### One more pull request

[PR #139](https://github.com/bestdan/cladogen/pull/139) changed tests and merged after the round had failed and before the rule was
replaced, so it counts towards neither. Its thread reports no lost check. An early review did lead it to change how two tests are
written, so that the check could find them. On its last commit, `test-integrity` ended at 01:59:48 on December 31 and `test-review` passed
at 02:03:36, which added 3 min 48 s.

### Result

**The first round's rule was missed again.** Every block was reported right and cleared without the owner, but both pull requests were
about 20 minutes late. In each, a block after co-review had passed led to a fix, new checks and another round of review.

## Feeds

- [Require test review, and judge it by its blocks](../decisions/2026-12-30-require-test-review.md)
