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
been without the check, as [defined below](#what-ready-later-means). Record each block, whether it was right, who cleared it
and how many tests the review accounted for.
[Issue #96](https://github.com/bestdan/cladogen/issues/96)

On December 30, 2026, the posted reviews and check logs confirmed the test counts, the blocks over dropped promises and the
outdated contract in PR #112. The delays below come from GitHub's records. The agent durations and job waits come from reports
by the agent threads that ran each pull request. Those reports also give the first block in PR #114, judge whether each block
was right and say that the owner answered questions on all three without reading a test diff. The reports and the threads'
logs are not saved in this repository, so nothing here can check what comes only from them.

## What ready later means

A pull request is ready when co-review has passed, its description holds what this repository's rules require, and the newest
run of each check has finished. Editing a description starts the checks again. **Ready later** is the time from when it would
have been ready without `test-review` to when it was ready with it. Commits and edits made because of `test-review` count as
delay. Waits for the owner, and the work that follows them, are left out. No run without the check exists, so that time is an
estimate and each delay is a range.

## Findings

| Pull request                                                           | Review time                                                                          | Job wait                  | Ready later                                          | Blocks and who cleared them                                                                                                                                                                 | Tests accounted for      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| [PR #112](https://github.com/bestdan/cladogen/pull/112)                | 52 s, 49 s and 53 s                                                                  | 55 s for the third review | 8 to 12 min. Not shown to be within the 10 min limit | Both blocks were right. The author updated the outdated publisher contract about GET request bodies. The owner cleared the remaining block over the dropped promise by approving the merge. | 6 new, 0 old             |
| [PR #113](https://github.com/bestdan/cladogen/pull/113)                | 1 min 35 s                                                                           | 3 s                       | At most 8 min                                        | Both dropped promises about which number schemas can be read were rightly flagged. The owner cleared both by approving the merge.                                                           | 11 new or changed, 1 old |
| [PR #114](https://github.com/bestdan/cladogen/pull/114)                | First review about 3.2 min. Last review 3 min 5 s, including 2 min 3 s for the agent | 3 s                       | 17 to 24 min. This missed the 10 min limit           | Both blocks were right. The author fixed an outdated line in the publisher contract. The owner cleared the block over the dropped promise about nested scopes by approving the merge.       | 23 new, 0 old            |
| [PR #119](https://github.com/bestdan/cladogen/pull/119)                | Pending                                                                              | Pending                   | Pending                                              | In progress                                                                                                                                                                                 | Pending                  |
| PR to close [issue #25](https://github.com/bestdan/cladogen/issues/25) | Pending                                                                              | Pending                   | Pending                                              | In progress                                                                                                                                                                                 | Pending                  |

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

### When each was ready

All times are UTC on December 29, 2026. Where a check's run time had to be estimated, it is 2 min 46 s to 4 min 55 s, the
range of the finished `Check` runs on PR #112.

| Pull request | Ready without it, at the earliest and latest | Ready with it | Ready later                 |
| ------------ | -------------------------------------------- | ------------- | --------------------------- |
| PR #112      | 00:30:17 to 00:34:20                         | 00:42:40      | 8 min 20 s to 12 min 23 s   |
| PR #113      | 00:40:55 to 00:47:46                         | 00:48:50      | 1 min 4 s to 7 min 55 s     |
| PR #114      | 11:59:06 to about 12:05                      | 12:22:46      | about 17 min to 23 min 40 s |

**PR #112.** Co-review closed at 00:27:31. The description then still lacked the
[public documents summary](../verification.md#check-real-documents), which a change to `src/document.ts` needs. The thread
added it at 00:29:22, while it waited for the test reviewer, and that started the checks again. Without the review it could
have added it from 00:27:31. The run that the edit started was cancelled by the fix for the block, so its end is estimated.
With the review, the last run started when the thread added the owner's question to the description at 00:37:51, and ended
at 00:42:40. A later commit, made after the owner answered, is left out.

A simpler definition also puts PR #112 over the limit. Counted from the first time co-review and every other check
had passed (00:27:28) to the first final result of `test-review` (00:38:12), it is 10 min 44 s.

**PR #113.** Co-review passed at 00:40:55, and the description was rewritten at 00:43:46.

**PR #114.** Co-review passed at 11:59:06 on the commit that the first test review blocked. That review was not posted, so
the block rests on the thread's report.

## Rule for going on

Every block must be right or cleared by the author without the owner. At least four of the five pull requests must be ready
no more than 10 minutes later than without the review. The rule allows one timing miss. Otherwise, fix the cause and time five
more, or take the numbers to the owner. No block should require the owner to read a test diff.
[Issue #96](https://github.com/bestdan/cladogen/issues/96)

## Result

**The rule was not met, so `test-review` stays optional.** PR #114 was ready more than 10 minutes later, and PR #112 cannot
be shown to have been within 10 minutes. Four of five within the limit can no longer be shown, whatever the last two pull
requests do. Their results are still to be added. The next step is the issue's: fix the cause and time five more, or take
the numbers to the owner.

## Feeds

- [Run the agent in co-review, and check its result in this repository's CI](../decisions/2026-12-30-run-the-agent-in-co-review.md)
