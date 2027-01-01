---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Refuse ties with earlier labels

## Context

A publisher can move an old label to another field with the same unit and scope. Both fields then have evidence for the request.

## Decision

Refuse a tie between two earlier labels or between an earlier and a current label. Let an already learned ID settle the tie as usual.

Let a field that more than one schema describes compete whatever its type or unit, if any of those schemas has the label and any states the scope.

## Consequences

Old apps avoid silently selecting the field that took the label. New apps that mean that field need unambiguous wording or an already learned ID too.

## Revisit when

The contract can establish which meaning the caller intends when an earlier label and a current one coincide.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior.

## Alternatives

Choosing the current label would silently change the value that old apps read.

Working out which type and unit the schemas of one field allow together would refuse fewer reads. Each attempt missed a way to write the field, and a miss returns the wrong measure.
