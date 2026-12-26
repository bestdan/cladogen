---
created: 2026-12-26
status: proposed
---

# Check test changes with mutations before agents may land them

Agents may one day land a change to tests without the owner. That is off today. `test-integrity` is the check that must show that
the tests did not get weaker. It plants 132 hand-written bugs and compares which code the tests run. **It misses about half of the edits that weaken a check on
behaviour.** Mutation testing makes 1,863 small changes to `src`, called mutants, and finds the rest. It would cost nothing on most
pull requests, and 1 to 4 minutes on one that changes any of nine of the twelve files.

I recommend two steps. **Plant two bugs now**, for the two misses that let the library return a wrong value. **Build the
mutation check before agent landing is switched on, and not sooner**, because until then the owner reads every test change.

## What is true today

The numbers are for commit `6fe521d`. Planted bugs added since then are not counted.

### What today's check misses

A script weakened the 12 test files that an agent may change. Each edit is one that a careless change could make, such as accepting any
error or deleting an assertion. All of the edits below still pass, with the same test names. I ran today's check and the
mutants on each.

| What the edit did                                      | One edit | Up to ten edits to a file |
| ------------------------------------------------------ | -------- | ------------------------- |
| Lost nothing: other tests still catch it               | 426      | 25                        |
| Lost only the wording of an error message              | 9        | 2                         |
| Lost a check on behaviour, and today's check fails     | 16       | 12                        |
| **Lost a check on behaviour, and only mutants see it** | **14**   | **14**                    |

Of the 14 single edits:

- **Two let the library return a value that it should refuse:** text that the publisher never listed, and text where a number was
  promised.
- One stops the library warning a host, before it calls a provider, that the reply would be refused.
- The others stop checking which error the host gets, or its `stage` or `target`, which the README tells hosts to read.

The edits are a sample of 1,864, spread evenly over files and kinds of edit. So the shares do not predict real pull requests. The
results are in [results.csv](references/results.csv) and [results-ten.csv](references/results-ten.csv), and
[a script](references/measure.mjs) repeats them. Its [totals](references/output.txt) are saved too.

### How often it would run

Only on a pull request that an agent could land and that changes a test. None of the 38 commits up to `6fe521d` was one. That covers five days
with agent landing off, so it says little about later.

### What it would cost

This is the wait on GitHub's 4-core machines, to try every mutant on the old and the new version of one file:

| Test file edited                                                     | Wait            |
| -------------------------------------------------------------------- | --------------- |
| `engine`, `catalog`, `fixtures`, `representation`, `scope`, `errors` | 1 to 2 minutes  |
| `reply`, `overhead`, `removed`                                       | 2 to 3½ minutes |
| `text`                                                               | 7 minutes       |
| `session`                                                            | 14 minutes      |
| `unmodelled`                                                         | 53 minutes      |

It comes on top of the 4 to 9 minutes that `test-integrity` takes. [Each file ran twice](references/ci-times.csv), except
`unmodelled`, where I doubled one run. Every mutant in the other 11 gave the same result both times.

Stryker, the tool that makes the mutants, adds 124 packages to a lockfile of 872.

## Proposal

**1. Now: plant two bugs** in `scripts/planted-bugs.mjs`:

- A session uses the publisher's own list of allowed text, so a later change to that list changes what it accepts.
- A number that may also be null accepts any value.

**2. Before agent landing is switched on: add one step to `test-integrity`.**

- **When it runs:** a test file changed, and an agent may land every changed file. Otherwise it passes at once.
- **What it does:** it runs the mutants against the old version of the changed test files, and then against the new. A deleted, new or renamed
  file is just missing from one side.
- **When it fails:** the old version caught a mutant, the new one misses it, and no other test file catches it. The log names the mutant. The author restores the
  check, or the owner lands the pull request.
- **What it ignores:** a mutant that changes only the wording of a message.
- **`unmodelled`:** a change to it always waits for the owner, because the check would take most of an hour. So does any
  change that takes the job past its 30-minute limit.

## Decisions

### Build it with agent landing, not now

Until then it guards nothing. The owner holds the switch, so the check can't be forgotten: the pull request that
switches agent landing on must link to it.

- **Rejected: never build it.** Half of the losses got past today's check.
- **Rejected: wait until a weakened test lands**, as the [planted bugs decision](../../decisions/2026-12-23-judge-test-changes-by-planted-bugs.md)
  says. Nobody would see it land. That is the case today's check misses.
- **Rejected: compare after landing, and open an issue.** Nobody would wait, but the weaker test would already be on `main`.
- **Rejected: plant many more bugs instead.** Each one adds 2 to 3 seconds to every full run, needed or not.
- **Rejected: keep every test file for the owner.** It is the simplest answer, but it leaves agents only the README to land.

### Store no baseline

The agreed outline stored the results for `main` from a background run. Trying both versions in the same run is simpler. There is
nothing to go missing, go stale or be tampered with, and both sides see the same `src`. A full run takes 4 hours
on one machine, so the baseline would lag behind `main`.

- **Rejected: a stored baseline.** It would halve the wait for a change that is already rare.

### Confirm a lost mutant with the planted-bug step

The changed file may miss a mutant that another test file still catches. That is harmless, and common: of 413 edits that
lost no check on behaviour, 83 did it. So the check needs a second look before it fails.

`test-integrity` already has one. For a planted bug it changes `src` and runs every test. A mutant is also a small change to `src`: I
applied all 1,863 to the source and each one still parses. So the check treats each lost mutant as a planted bug, and
fails at the first that no test notices. Each one takes 2 to 3 seconds in CI if a test notices. Half of the edits
that lost a mutant lost 3 or fewer, and nine in ten lost 10 or fewer.

- **Rejected: fail at once and let the owner decide.** It is simpler, but would have stopped 83 harmless edits to catch 23.

### Run on drafts too

`test-integrity` must always report. If it passed on a draft without looking, that pass would still stand when the draft became ready.

- **Rejected: wait until the pull request is ready.** It needs a second trigger, to save a few minutes on a rare change.

### Count a timeout as caught

A slow machine can turn a miss into a timeout. Counted as caught, it can hide a loss on the new side, or make one up on the old side.
Running the job again clears up the second. Neither happened in 11 files run twice.

- **Rejected: hold every timeout.** Four mutants time out every time, because they loop for ever.

## What it does not protect against

- **Intent.** A pull request that touches the check itself waits for the owner. But test code could detect a mutant, as it
  can a planted bug today.
- **`main` moving.** `test-integrity` compares with `main` as it was when the check started, as it does today.

## Not decided here

- Whether and when to switch agent landing on.
- Making `test-integrity` pass quickly when a change can't affect the tests. That is separate work, and this design assumes it.
- Whether to split `session` and `unmodelled` over several machines.

I timed the mutant runs in CI but did not build the whole step. If it stops harmless changes in practice, drop it.

## Graduation

- Decision records: compare the old and new tests by mutations, with these measurements; store no baseline. They replace the "revisit
  when" about mutation testing in `2026-12-23-judge-test-changes-by-planted-bugs.md`.
- Convention: the "Changing tests" section of `dev_docs/verification.md` says when the step runs and what to do when it fails.
