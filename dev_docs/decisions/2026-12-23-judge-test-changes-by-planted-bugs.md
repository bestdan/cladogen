---
created: 2026-12-23
status: accepted
convention: ../verification.md
---

# Judge a test change by whether the tests still notice planted bugs

> [!NOTE]
> 2026-12-31: This check missed 14 of 30 edits that weakened a test, so general mutation testing was worth its cost. The first item
> under "Revisit when" is settled: [mutants and an agent](2026-12-31-judge-test-changes-with-mutants-and-an-agent.md) now judge a test change too.
> The check stays, because it caught losses that no mutant showed.

## Context

An agent may land a pull request without the owner reading it if the merge policy allows every changed
path. The policy cannot tell an improved test from a gutted one. Listing more test files as the owner's
brings back the reviews that the policy exists to avoid.

Signals that are cheaper to collect miss the likeliest harm, which is a test that runs the same code and
checks less. Two one-line edits to `tests/errors.test.ts` were measured: checking an exception's type
instead of its identity, and dropping a setup line. After each, all tests passed with the same names and
the same covered statements and branches. A bug that the test used to notice then went unnoticed.

Planting bugs was already practical. A [research script](../research/2026-12-22-value-free-binding-reuse/references/seeded-faults.mjs)
plants 18, but it is a dated record that nothing runs.

## Decision

A CI check plants each bug from a list in a copy of the library and fails unless some test fails. The
list covers every decision record that a test can confirm. Any test may do the noticing. The list and the
check are reserved for the owner. Coverage, test names and assertion counts back it up.

## Consequences

- Good, because tests can be rewritten or strengthened without the owner reading them.
- Good, because a decision record's confirmation is checked, not only cited.
- Bad, because a weaker assertion passes if no planted bug depends on it.
- Bad, because a bug must be repaired when the code it edits changes. That work falls on changes to `src`,
  which the owner reviews anyway.
- Bad, because every pull request pays for one run of the suite per bug.
- Bad, because code in a test file could detect a planted bug or tamper with the result. The check guards
  against carelessness, not intent.

## Revisit when

- A weakened test lands because no planted bug depended on it. General mutation testing, which generates
  bugs instead of listing them, is then worth its cost.
- Repairing planted bugs takes longer than reading the test changes would.

## Confirmation

The check runs a copy with no bug and fails if any test does. Nothing checks that a new decision record
comes with a planted bug. That rests on review.

## Alternatives

- **Named behaviours that tests claim to cover:** a test keeps its claim while its assertion weakens.
- **Coverage alone:** passed both measured edits.
- **Holding every change that removes a line from a test:** close to the path rule it would replace,
  because most edits to a test remove a line.
- **General mutation testing:** its run time and its fit with this build are unmeasured.
