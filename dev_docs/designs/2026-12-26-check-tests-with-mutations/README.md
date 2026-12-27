---
created: 2026-12-26
status: proposed
---

# Keep test changes for the owner until a stronger check exists

The [merge policy](../../../.github/merge-policy.yml) lets agents land most test changes without the owner, once agent landing is
switched on. It is off today. `test-integrity` is the check that must then show that the tests did not get weaker. It plants
hand-written bugs and compares which code the tests run. I weakened tests on purpose to try it. **It missed 14 of the 30 edits
that measurably weakened a check on behaviour.**

I recommend one small pull request now: **keep test changes for the owner**, and plant two bugs for the two misses that let the
library return a wrong value.

Mutation testing makes many small changes to `src`, called mutants, and looks for ones that no test catches. It could find most
of the other misses. It is worth building only if the owner wants agents to land test changes. So this design says how it would work and
what it would cost, and leaves that choice for then.

## What is true today

The numbers are for commit `6fe521d`, which had 132 planted bugs. Planted bugs and test files added since then are not counted.

A script found 1,864 ways to weaken the 12 test files that an agent may change. Each is an edit that a careless change could make,
such as accepting any error or deleting an assertion. It tried 560 of them, spread evenly over files and kinds of edit. In 95, a test
failed or was left asserting nothing. The table counts the other 465, which all pass with the same test names. I tried
every planted bug and 1,863 mutants on each, and today's coverage comparison on those that lost one.

| What the edit did                                      | One edit | Up to ten edits to a file |
| ------------------------------------------------------ | -------- | ------------------------- |
| No planted bug or mutant was lost                      | 426      | 25                        |
| Lost only the wording of an error message              | 9        | 2                         |
| Lost a check on behaviour, and today's check fails     | 16       | 12                        |
| **Lost a check on behaviour, and only mutants see it** | **14**   | **14**                    |

Of the 14 single edits:

- **Two let the library return a value that it should refuse:** text that the publisher had not listed when the contract was checked,
  and text where a number was promised.
- One stops the library warning a host, before it calls a provider, that the reply would be refused.
- The others stop checking which error the host gets, or its `stage` or `target`, which the README tells hosts to read.

The sample is even, and real changes are not, so the shares do not predict real pull requests. The results are in
[results.csv](references/results.csv) and [results-ten.csv](references/results-ten.csv), and [a script](references/measure.mjs)
repeats them. Its [totals](references/output.txt) are saved too.

## Proposal

In one pull request:

- **Take `tests/*.test.ts` out of `auto`** in the merge policy. Test changes then wait for the owner, even if agent landing is
  switched on.
- **Plant two bugs** in `scripts/planted-bugs.mjs`. In one, `validate` keeps the publisher's own list of allowed text, so a later
  change to that list changes what it accepts. In the other, a number that may also be null accepts any value.
- **Correct the text that this makes false.** `dev_docs/verification.md` and the first comment in `scripts/test-integrity.mjs` say that
  a test change that passes need not be read. The first comment in the merge policy says that test files are in `auto`.

## If the owner later wants agents to land test changes

There are four choices.

| Choice                                 | What it would catch                                                      | What it would cost                                                            |
| -------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Go on keeping them for the owner       | What the owner notices                                                   | The owner reads each one                                                      |
| Plant a bug for each miss              | Up to 12 more of the 14. I have not tried to write these bugs            | 2 to 3 seconds for each bug, on every full run                                |
| Try mutants before a test change lands | 9 more of the 14, and the same kinds of loss in edits that I did not try | A few minutes' wait on a pull request that needs it, and none on others       |
| Try mutants after it lands             | The same, and the three in `unmodelled`                                  | No wait, but the weaker test stays on `main` until someone acts on the report |

Mutants add 9 because the two new bugs already cover two. The other three are in `unmodelled`, which is too slow to wait for. Eight of
the nine are about which error the host gets.

A mutation check would seldom run. None of the 38 commits up to `6fe521d` was a change that an agent could land and that touched a test.
All 18 that changed a test file also changed files that the policy keeps for the owner.

### How a mutation check before landing would work

It would be a new required check, beside `test-integrity` and on its own machine.

- **When it runs:** a pull request changes a test file, and an agent could land it if `tests/*.test.ts` were in `auto`. Drafts count,
  because a pass on a draft still stands when the draft is ready. On any other pull request into `main` it passes at once.
- **What it does:** it tries every mutant on the old version of the changed test files. Then it tries the ones that they caught on
  the new version. A deleted, new or renamed file is just missing from one side.
- **When it fails:** the old version caught a mutant, and now no test file does. The log names the mutant. The author restores the
  check, or the owner merges the pull request past the failure.
- **What it ignores:** a mutant that changes only the wording of a message.
- **What it cannot judge:** two files would join the policy's list of files kept for the owner. `unmodelled` takes 53 minutes. `fixtures`
  tests data outside `src`, so no mutant can show that it got weaker.

**It needs a second look before it fails.** 436 of the 465 edits are to the 11 files other than `unmodelled`. In 23, a lost mutant
showed a lost check on behaviour. In 83 more, the edited file lost a mutant that another test file still catches. So the check would
treat each lost mutant as a planted bug, and run every test. Each takes 2 to 3 seconds in CI if a fast test notices. Half of the
edits that lost a mutant from their own file lost 3 or fewer, and nine in ten lost 10 or fewer.

**It must be required before the policy changes.** Otherwise an open pull request could land with no result from it. So the order is:

1. Land the check and make it required. It runs on test changes from then on, although they still wait for the owner. A pull request
   from before it has no result, so it cannot land until it is updated from `main`.
2. Put `tests/*.test.ts` back in `auto`.

### What that check would cost

This is the wait on GitHub's 4-core machines to try every mutant on the old and the new version of one file. The real wait
should be shorter, because the new version skips the mutants that the old one missed. The second look is extra.

| Test file edited                                         | Wait            |
| -------------------------------------------------------- | --------------- |
| `engine`, `catalog`, `representation`, `scope`, `errors` | 1 to 2 minutes  |
| `reply`, `overhead`, `removed`                           | 2 to 3½ minutes |
| `text`                                                   | 7 minutes       |
| `session`                                                | 14 minutes      |

`test-integrity` takes 4 to 9 minutes at the same time, so most of these would add little. [Each file ran twice](references/ci-times.csv),
and every mutant gave the same result both times. `unmodelled` ran once, and I doubled its time.

Stryker, the tool that makes the mutants, adds 124 packages to a lockfile of 872.

### What it would still miss

- **A check that no mutant depends on.** Nothing would show that it got weaker.
- **Two pull requests at once.** Each could remove a check because the other file still has it. Both would pass, because each is compared
  with `main` as it was when its check started. That is true of `test-integrity` today.
- **A pull request moved to another base.** Changing the base to `main` does not run the checks again. That is true today too.
- **Intent.** Test code could detect a mutant, as it can a planted bug today.

## Decisions

### Keep test changes for the owner until a stronger check exists

Agent landing is a setting on GitHub, not a file. So no pull request switches it on, and no review would ask whether the tests are
protected. The policy is a file that only the owner can change. With tests out of it, forgetting this is safe.

The cost is that agents could land only changes to the root README. That would have affected none of the 38 commits. While landing is
off, the tool that lands pull requests posts what it would have done. Those verdicts would also say that a test change waits for the owner.

- **Rejected: leave the policy alone and remember to build a check first.** Nothing would enforce it.
- **Rejected: wait until a weakened test lands**, as the [planted bugs decision](../../decisions/2026-12-23-judge-test-changes-by-planted-bugs.md)
  says. Nobody would see it land. That is the case today's check misses.

### Leave the choice of a stronger check open

- **Rejected: build the mutation check now.** While the owner reads every test change, it guards nothing.
- **Rejected: rule it out now.** Only mutants could find misses that nobody has listed.
- **Rejected: plant bugs for the other misses now.** They would slow every full run. The two chosen now are the ones that return a wrong value.

## Not decided here

- Whether and when to switch agent landing on, and which of the four choices to take then.
- How a mutation check would treat timeouts and errors. Two mutants time out every time, and one ends in an error.

I timed the mutant runs in CI but did not build the step.

## Graduation

- Decision record: keep test changes for the owner until a stronger check exists. It keeps the four choices and these measurements,
  because this design is then deleted. It replaces the "Revisit when" item about mutation testing in
  `2026-12-23-judge-test-changes-by-planted-bugs.md`.
- Convention: the "Changing tests" section of `dev_docs/verification.md` says that the owner reads each test change.
