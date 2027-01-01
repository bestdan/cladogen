---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Keep one main label for a learned ID

## Context

After a rename, a session can read by the earlier label and then be asked for the current one. A reused ID can look exactly like that sequence.

## Decision

Keep the main label that first taught an ID. Use aliases to accept other wording within that role.

## Consequences

Fresh reads can use either label. A session that changes its main label for a known ID gets the same identity refusal as before.

## Revisit when

Callers have evidence that distinguishes a request with new wording from a reused ID.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior.

## Alternatives

Accepting any main label on later reads would hide reuse of an ID for another meaning.
