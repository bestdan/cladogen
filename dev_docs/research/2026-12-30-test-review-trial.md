---
created: 2026-12-30
question: "How much does test review delay real pull requests, and what does it block?"
feeds: ../decisions/2026-12-30-run-the-agent-in-co-review.md
---

# Timing test review on real pull requests

## Question

How much later are real changes to tests ready with `test-review`, and does it block the right changes?

## Method

Time the next five pull requests that change tests in ordinary work, including any where the review fails to run. Measure how
long the agent takes, how long the job waits for its review, and how much later the pull request is ready than it would have
been without the check. Record each block, whether it was right, who cleared it and how many tests the review accounted for.
[Issue #96](https://github.com/bestdan/cladogen/issues/96)

On December 30, 2026, the posted reviews and check logs confirmed the test counts, the blocks over dropped promises and the
outdated contract in PR #112. GitHub shows when comments were posted and jobs ran. The agent durations, job waits and estimates
of added delay below come from reports by the agent threads that ran each pull request. Those reports also give the first block
in PR #114, judge whether each block was right and say that the owner answered questions on all three without reading a test
diff. The reports are not saved in this repository, so nothing here can check what comes only from them.

## Findings

| Pull request                                                           | Review time                                                                          | Job wait                  | Ready later                                                                                | Blocks and who cleared them                                                                                                                                                                 | Tests accounted for      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| [PR #112](https://github.com/bestdan/cladogen/pull/112)                | 52 s, 49 s and 53 s                                                                  | 55 s for the third review | About 10 min                                                                               | Both blocks were right. The author updated the outdated publisher contract about GET request bodies. The owner cleared the remaining block over the dropped promise by approving the merge. | 6 new, 0 old             |
| [PR #113](https://github.com/bestdan/cladogen/pull/113)                | 1 min 35 s                                                                           | 3 s                       | About 2 min, excluding the wait for the owner                                              | Both dropped promises about which number schemas can be read were rightly flagged. The owner cleared both by approving the merge.                                                           | 11 new or changed, 1 old |
| [PR #114](https://github.com/bestdan/cladogen/pull/114)                | First review about 3.2 min. Last review 3 min 5 s, including 2 min 3 s for the agent | 3 s                       | About 17 min from the start of the first review to readiness. This missed the 10 min limit | Both blocks were right. The author fixed an outdated line in the publisher contract. The owner cleared the block over the dropped promise about nested scopes by approving the merge.       | 23 new, 0 old            |
| [PR #119](https://github.com/bestdan/cladogen/pull/119)                | Pending                                                                              | Pending                   | Pending                                                                                    | In progress                                                                                                                                                                                 | Pending                  |
| PR to close [issue #25](https://github.com/bestdan/cladogen/issues/25) | Pending                                                                              | Pending                   | Pending                                                                                    | In progress                                                                                                                                                                                 | Pending                  |

The posted reviews supplied zero bugs, and the final logs reported no lost checks on the first three pull requests.
[PR #112 contract block](https://github.com/bestdan/cladogen/actions/runs/52417242426/job/162145572409),
[PR #112 final check](https://github.com/bestdan/cladogen/actions/runs/52477844615/job/162346401956),
[PR #113 final check](https://github.com/bestdan/cladogen/actions/runs/52487259778/job/162378018665),
[PR #114 final check](https://github.com/bestdan/cladogen/actions/runs/52518644750/job/162485335727)

The first three ran under the rules before PR #115. Now only an added, changed or removed entry in
[`dev_docs/promises.md`](../promises.md) leads to an owner question, and approving the merge is the answer. PR #116 was the first
with a changed entry. Its check passed and printed one question. It changed no tests, so it sits outside the five.
[PR #115](https://github.com/bestdan/cladogen/pull/115),
[PR #116 check](https://github.com/bestdan/cladogen/actions/runs/52730201444/job/163197499809)

## Rule for going on

Every block must be right or cleared by the author without the owner. At least four of the five pull requests must be ready
no more than 10 minutes later than without the review. The rule allows one timing miss. Otherwise, fix the cause and time five
more, or take the numbers to the owner. No block should require the owner to read a test diff. After the documentation merges,
update open pull requests from `main` before the owner adds `test-review`, with GitHub Actions as its source, to the required
checks of `protect-main`. [Issue #96](https://github.com/bestdan/cladogen/issues/96)

## Feeds

- [Run the agent in co-review, and check its result in this repository's CI](../decisions/2026-12-30-run-the-agent-in-co-review.md)
