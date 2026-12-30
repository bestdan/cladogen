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

On December 30, 2026, the posted reviews and check logs confirmed the test counts, the blocks over dropped promises, the
outdated contract in PR #112 and the lost check in PR #119. The delays below come from GitHub's records. The agent durations
and job waits come from reports by the agent threads that ran each pull request. Those reports also give the first block in
PR #114, judge whether each block on the first four was right and say that the owner answered questions on the first three
without reading a test diff. The reports and the threads' logs are not saved in this repository, so nothing here can check
what comes only from them.

## What ready later means

A pull request is ready when co-review has passed, its description holds what this repository's rules require, and the newest
run of each check has finished. Editing a description starts the checks again. **Ready later** is the time from when it would
have been ready without `test-review` to when it was ready with it. Commits and edits made because of `test-review` count as
delay. Waits for the owner, and the work that follows them, are left out. No run without the check exists, so that time is an
estimate and each delay is a range.

## Findings

| Pull request                                            | Review time                                                                          | Job wait                                                            | Ready later                                          | Blocks and who cleared them                                                                                                                                                                 | Tests accounted for      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| [PR #112](https://github.com/bestdan/cladogen/pull/112) | 52 s, 49 s and 53 s                                                                  | 55 s for the third review                                           | 8 to 12 min. Not shown to be within the 10 min limit | Both blocks were right. The author updated the outdated publisher contract about GET request bodies. The owner cleared the remaining block over the dropped promise by approving the merge. | 6 new, 0 old             |
| [PR #113](https://github.com/bestdan/cladogen/pull/113) | 1 min 35 s                                                                           | 3 s                                                                 | At most 8 min                                        | Both dropped promises about which number schemas can be read were rightly flagged. The owner cleared both by approving the merge.                                                           | 11 new or changed, 1 old |
| [PR #114](https://github.com/bestdan/cladogen/pull/114) | First review about 3.2 min. Last review 3 min 5 s, including 2 min 3 s for the agent | 3 s                                                                 | 17 to 24 min. This missed the 10 min limit           | Both blocks were right. The author fixed an outdated line in the publisher contract. The owner cleared the block over the dropped promise about nested scopes by approving the merge.       | 23 new, 0 old            |
| [PR #119](https://github.com/bestdan/cladogen/pull/119) | 4 min 53 s and 2 min 9 s                                                             | Not reported. The reviews also waited 5 min 23 s and 4 s for checks | 24 to 30 min. This missed the 10 min limit           | The block was right: the change had dropped the only check that an integer with a nested title ties with a number. The author restored the test without the owner.                          | 21 new, 0 old            |
| [PR #121](https://github.com/bestdan/cladogen/pull/121) | 15 min 35 s                                                                          | Not reported. The review also waited 5 min 30 s for checks          | 16 min 33 s. This missed the 10 min limit            | The review found nothing to block. The job was red only while no review was posted, and the posted review cleared it. The pull request then merged with the reviewed commit unchanged.      | 31 new or changed, 5 old |

The posted reviews supplied zero bugs, and the final logs reported no lost checks on the first three pull requests. On PR #119
the first review supplied one bug, which showed a lost check. The second passed, with all 12 promises kept and no question
for the owner. On PR #121 the review supplied no bug and reported no lost check. It accounted for 5 old tests that expected
every late reply to be refused, which that change drops on purpose, and it put one question to the owner, on the
`expected-version` promise. All three red runs on each of its two commits failed because no review file existed yet.
[PR #112 contract block](https://github.com/bestdan/cladogen/actions/runs/52417242426/job/162145572409),
[PR #112 final check](https://github.com/bestdan/cladogen/actions/runs/52477844615/job/162346401956),
[PR #113 final check](https://github.com/bestdan/cladogen/actions/runs/52487259778/job/162378018665),
[PR #114 final check](https://github.com/bestdan/cladogen/actions/runs/52518644750/job/162485335727),
[PR #119 first review](https://github.com/bestdan/cladogen/pull/119#issuecomment-8219869732),
[PR #119 final review](https://github.com/bestdan/cladogen/pull/119#issuecomment-8220369479),
[PR #121 review](https://github.com/bestdan/cladogen/pull/121#issuecomment-8221645376),
[PR #121 final check](https://github.com/bestdan/cladogen/actions/runs/52751397010/job/163281094264)

The first three ran under the rules before PR #115. Now only an added, changed or removed entry in
[`dev_docs/promises.md`](../promises.md) leads to an owner question, and approving the merge is the answer. PR #116 was the first
with a changed entry. Its check passed and printed one question. It changed no tests, so it sits outside the five.
[PR #115](https://github.com/bestdan/cladogen/pull/115),
[PR #116 check](https://github.com/bestdan/cladogen/actions/runs/52730201444/job/163197499809)

### When each was ready

All times are UTC, on December 29, 2026 for the first three pull requests and December 30 for PRs #119 and #121. Where a check's run time
had to be estimated, it is 2 min 46 s to 4 min 55 s, the range of the finished `Check` runs on PR #112. For PR #119 the longest
is its own 5 min 52 s run.

| Pull request | Ready without it, at the earliest and latest | Ready with it | Ready later                 |
| ------------ | -------------------------------------------- | ------------- | --------------------------- |
| PR #112      | 00:30:17 to 00:34:20                         | 00:42:40      | 8 min 20 s to 12 min 23 s   |
| PR #113      | 00:40:55 to 00:47:46                         | 00:48:50      | 1 min 4 s to 7 min 55 s     |
| PR #114      | 11:59:06 to about 12:05                      | 12:22:46      | about 17 min to 23 min 40 s |
| PR #119      | 11:43:07 to about 11:49                      | 12:13:11      | about 24 min to 30 min 4 s  |
| PR #121      | 12:43:09                                     | 12:59:42      | 16 min 33 s                 |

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

**PR #119.** Co-review's pass was carried to the commit under test at 11:37:22, and `Check` passed on it at 11:43:07. The later
bound allows one rewrite of the description and the checks that it starts again. With the review, the block led to a new commit,
a second round of co-review and new checks. The last one, `test-review`, finished at 12:13:11. The job also failed while it
waited for its review or for other checks, and passed on a later run.

**PR #121.** `Check`, the last of the other checks, finished at 12:43:09, and `test-review` passed at 12:59:42. The
description was not edited, so both bounds are the same.

## Rule for going on

Every block must be right or cleared by the author without the owner. At least four of the five pull requests must be ready
no more than 10 minutes later than without the review. The rule allows one timing miss. Otherwise, fix the cause and time five
more, or take the numbers to the owner. No block should require the owner to read a test diff.
[Issue #96](https://github.com/bestdan/cladogen/issues/96)

## Result

**The rule was not met, so `test-review` stays optional.** All five are in. PRs #114, #119 and #121 were ready more than 10
minutes later, PR #112 cannot be shown to have been within 10 minutes, and only PR #113 was shown to be within it.

There are two causes:

- The test review runs last, so a finding, even a right one, costs another fix, round of code review, CI run and test review
  (#112, #114 and #119).
- The review itself can take more than 10 minutes when it finds nothing to block (#121).

The next step is to fix both, and then to time five more pull requests. A fix for each is open and not merged.
[workflow-skills #2268](https://github.com/bestdan/workflow-skills/pull/2268) starts the test review beside the code review,
and [PR #123](https://github.com/bestdan/cladogen/pull/123) tells the reviewer which tests it need not run. Neither has been
through the timing trial.

## Feeds

- [Run the agent in co-review, and check its result in this repository's CI](../decisions/2026-12-30-run-the-agent-in-co-review.md)
