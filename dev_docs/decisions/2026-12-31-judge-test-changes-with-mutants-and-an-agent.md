---
created: 2026-12-31
status: accepted
supersedes: 2026-12-23-a-missing-test-needs-the-owner.md
convention: ../verification.md
---

# Judge test changes with mutants and an agent, not the owner

## Context

`test-integrity` alone could not judge a change to the tests. It missed losses, because it plants only bugs that someone listed. It
also sent harmless changes to the owner, because it failed when a test was renamed, merged with another or removed.

In a trial in December 2026, six fresh agents judged edits that each weakened or removed something, shuffled and unlabelled:

| Edits                                                | `test-integrity` | Mutants   | Reviewing agent                   |
| ---------------------------------------------------- | ---------------- | --------- | --------------------------------- |
| 30 that stopped checking some behaviour              | 16 caught        | 26 caught | 30 caught                         |
| 30 where no planted bug or mutant had noticed a loss | 0 caught         | 0 caught  | 11 caught, each with a proven bug |
| 6 in `fixtures`                                      | 0 caught         | 0 caught  | 2 blocked, both wrongly           |

The first 30 were found with mutants and planted bugs, so the scores of those two checks there show only that they work. `test-integrity`
caught the 4 that the mutants missed. A seventh agent found all 8 wrong expected answers among 16 new tests, and let the other 8 through.

This was one run with one model, on one small edit at a time. [PR #73](https://github.com/bestdan/cladogen/pull/73) has each verdict and bug.

## Decision

Three required checks judge a change to the tests: `test-integrity`, `lost-checks` with its mutants, and `test-review` with its agent. The
owner need not read the change. `tests/*.test.ts` is back in `auto` in the [merge policy](../../.github/merge-policy.yml), apart from the
files that the policy reserves by name.

`test-integrity` now lists a missing or renamed test and does not fail over it. The reviewing agent must answer for each one, and
`lost-checks` fails if the old tests catch a mutant that no test catches now. Everything else that `test-integrity` fails on stays.

## Consequences

- Good, because an agent can rename, merge or rewrite tests without the owner, and puts back by itself what it lost.
- Good, because the three cover each other. Mutants try many small changes and need no judgement. The agent covers expected answers,
  `fixtures` and old tests that no longer fit the new `src`.
- Bad, because a loss goes unseen if no planted bug or mutant shows it and the agent does not think of it.
- Bad, because only the agent judges the replacement for an old test that no longer runs. This matters most when `src` changes, and the
  owner merges those pull requests.
- Bad, because two pull requests at once could each remove a check that the other still has.
- Bad, because test code could detect a mutant, and an agent could post a false review. The checks guard against carelessness, not intent.
- Bad, because switching `test-review` off now takes [a second step](../verification.md#turn-the-review-off). Nothing enforces it.

This does not switch agent landing on. Only the owner does that.

## Revisit when

- A weakened test lands although all three checks passed.
- The trial in [the decision to require `test-review`](2026-12-30-require-test-review.md) ends with that check switched off.

## Confirmation

The ruleset of `main` requires all three checks. [A test](../../scripts/test-integrity.test.mjs) checks that `test-integrity`
lists a renamed test without failing, and still fails if code no longer runs.

## Alternatives

- **Keep test changes for the owner.** That moves the problem to the owner and does not solve it.
- **Mutants alone.** They cannot judge an expected answer, `fixtures`, or an old test that no longer fits the new `src`.
- **An agent alone.** One trial is little evidence, and nothing would show when it misses something.
- **A planted bug for each miss.** It catches only the losses already found.
