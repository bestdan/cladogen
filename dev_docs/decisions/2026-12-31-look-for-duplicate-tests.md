---
created: 2026-12-31
status: accepted
convention: ../routines/test-tidy-up.md
---

# Look for duplicate tests, not for tests that lose no mutant

## Context

The owner wants fewer and faster tests that protect as much as before. An agent looks for some to take out each week, and the owner
merges the result without reading the test changes.

`lost-checks` offers an easy way to choose them: take out any test without which every mutant is still caught. Measured on commit
`4e3140a`, without the `reuse` tests ([issue #98](https://github.com/bestdan/cladogen/issues/98)):

| Tests                                                      | Number |
| ---------------------------------------------------------- | ------ |
| Could each go alone, with every caught mutant still caught | 690    |
| Are the only test to catch some mutant                     | 97     |
| All                                                        | 787    |

So that rule would allow almost any removal. Many of the 690 look spare only because of each other, and cannot all go.

It would also lose checks that no mutant shows. In [the trial](2026-12-31-judge-test-changes-with-mutants-and-an-agent.md) of 60 edits that
weakened or removed something, the mutants passed 34 and the planted bugs passed 44. No mutant or planted bug noticed 30 of them, and the
reviewing agent proved a real loss in 11 of those.

## Decision

[The weekly search](../routines/test-tidy-up.md) looks for tests that repeat each other. It takes one out only if it can name, for each thing
that the test checks, another test that checks it, and show a bug that both catch. A green `lost-checks` is needed, but is not a reason.

**It runs once a week, and the owner merges each pull request that comes of it.** Agent landing is off, and the search does not need it. On
2027-01-01 the owner chose to keep it weekly, although three runs by hand (`catalog`, `session` and `overlap`) had found nothing worth
changing.

## Consequences

- Good, because a check that no mutant shows has to be accounted for before its test goes.
- Good, because the reason for each removal can be tried again: it names a test and a bug.
- Bad, because it finds much less, and most runs should change nothing.
- Bad, because the agent makes the list of what a test checks, and can leave something out. `test-review` is the only other look at that.

## Revisit when

- A removal lands and turns out to have lost a check.
- Four weekly runs have ended. The job stays only if at least two of them landed a change, no check was lost, and the owner did nothing
  beyond approving merges.

## Confirmation

Nothing checks the choice of tests. `lost-checks`, `test-integrity` and `test-review` judge each pull request that comes of it.

## Alternatives

- **Take out tests that lose no mutant, one at a time.** Each step would pass, and the checks that no mutant shows would go.
- **Take out the slowest tests.** Most of the time is in the random ones, and fewer cases there find less.
