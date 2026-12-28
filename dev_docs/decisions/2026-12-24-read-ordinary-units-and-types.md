---
created: 2026-12-24
status: accepted
convention: ../publisher-contract.md
---

# Read units, integers and nulls the way publishers already write them

The rule below about a `type` beside an `anyOf` describes the original decision. See
the [publisher contract](../publisher-contract.md#always-required) for the current rule on combined schemas.

## Context

An output could be read only if its type was `number` and its whole description was `Unit: <unit>`. That took the
description away from the people it is for. It also refused an `integer`, such as an amount in cents, and any value that may
be absent. Some schema generators write such a value only as an `anyOf`.

Separately, a null in the reply was returned for a plain `number`, although the publisher never said there could be one.

## Decision

- **Unit.** It comes from `x-unit`, compared exactly. A description that is exactly `Unit: <unit>` still works. An output
  that states two different units has none, so it cannot be read.
- **Integer.** An `integer` output satisfies a caller that asks for a `number`. The reply must then hold an integer.
- **Declared null.** It is returned as null. A publisher declares it with a two-item type list, or with an `anyOf` of one
  numeric schema and exactly `{"type": "null"}`. Any other `anyOf` is still refused.
- **Undeclared null.** It is refused as `invalid_reply`.
- **The number inside an `anyOf` may not have its own label, scope or ID.** Those could contradict the ones beside the
  `anyOf`, and ignoring them could return the wrong measure. Other keywords, such as `minimum`, are not checked, as on any
  other number.
- **An output that has both a `type` and an `anyOf` is not read**, even if they agree. The `anyOf` could contradict the
  `type`, and reading only the `type` would hide that. The same holds for the number inside an `anyOf`.
- **Units that disagree still count as a tie.** Such an output is
  [compared like any part that cannot be read](2026-12-23-compare-what-is-not-read.md), because it may be the one the
  caller wants.

Input labels are unchanged.

## Consequences

- Good, because a description can be prose, and an ordinary generated schema can be read.
- Good, because null now means what the publisher declared, not a fault in the reply.
- Bad, because a host that relied on an undeclared null must have its publisher declare it. The refused reply also teaches
  no ID, so the session cannot follow that output to a new label. Four reads in the
  [independent set](../research/2026-12-22-independent-run/README.md) change for these reasons.
- Bad, because an output with both a `type` and an `anyOf` could be read before. Its publisher must now drop one of them.
- Two outputs that share a label and scope, one a `number` and one an `integer` in the same unit, are now a tie. Before,
  only the `number` could be read.
- An output that may be null is now compared like any other number. If it states another unit, or none, it no longer
  makes the read of its neighbour ambiguous.

## Revisit when

- Publishers commonly put the label, scope or ID inside the `anyOf`, and cannot move them.
- Cladogen reads OpenAPI 3.0, which declares null with `nullable`.

## Confirmation

`tests/representation.test.ts` covers each form, each refusal and each kind of tie. `tests/reuse.test.ts` changes the form
between revisions and checks that a reused binding follows the current one.

## Alternatives

- **Prefer `x-unit` when the two units disagree:** one of them is wrong, and nothing says which.
- **Return an undeclared null:** the caller could not tell a missing value from a broken reply.
- **Merge the label, scope and ID from inside an `anyOf`:** it reads more documents, but needs a rule for every way they
  can disagree.
