---
created: 2026-12-30
status: superseded
superseded_by: 2027-01-01-describe-inputs-separately.md
convention: ../direction.md
---

# Design a separate listing for operation inputs

## Context

A host that already makes calls can use a list of reply fields now. Inputs also include path, query, and body shapes.

## Decision

Limit `describeReply` to the reply. Design the operation input listing separately.

## Consequences

Hosts can use the reply API without adopting an input representation. Listing inputs remains open.

## Revisit when

A specific caller needs a contract-driven way to show operation inputs.

## Alternatives

Listing both in one call would require an input representation before apps could discover reply fields.
