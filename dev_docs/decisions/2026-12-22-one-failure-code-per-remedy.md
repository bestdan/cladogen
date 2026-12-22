---
created: 2026-12-22
status: accepted
convention: ../read-failures.md
---

# Read failure codes follow remedies, not conditions

## Context

A host has to choose what to do when a read fails, and before this change it had only error text.
`unauthorized operation` covered a stale binding, a duplicated operation ID and a missing operation,
which three different parties must fix. Many refusal conditions share a remedy, and the same remedy
can arise at several stages.

## Decision

Each `ReadError` code stands for one remedy. Conditions that share a remedy share a code and differ
in the message. The stage and the affected operation, role or output are separate fields.

## Consequences

- Good, because a host that branches on `code` handles every condition the library reports.
- Good, because a new condition with a known remedy does not change the public list.
- Bad, because a host that needs to tell two conditions with one remedy apart has only the message,
  which can change.

## Revisit when

- A host needs to act differently on two conditions that share a code. Their remedies then differ,
  and the code should be split.

## Confirmation

`tests/errors.test.ts` checks the code and stage of each refusal. Nothing checks that a new code has
a new remedy. That rests on review.

## Alternatives

- **One code per condition:** gives hosts a longer list with no extra choices.
- **Codes that include the stage:** repeats each remedy once per stage.
