---
created: 2026-12-26
status: accepted
convention: ../read-failures.md
---

# Learn the IDs of columns apart from those of single values

## Context

When a read finds a value by its label, a session remembers the ID beside it, and uses that ID later if the label changes. A column
and a single value can ask for the same label, scope, type and unit. If both used one memory, a series could teach an ID that then
changes what a single value returns, or gets it refused. A caller that never asks for a series could not be affected, but one that
adds a series would change its other reads.

## Decision

A session keeps what it learns from the columns of a series apart from what it learns from single values. Neither uses the other's
IDs.

## Consequences

- Good, because adding a series to an app changes no read of a single value.
- Bad, because a value that moves from a list to a single field is not recognized by its ID. Its label must still match.

## Revisit when

- Publishers move values between a list and a single field, and change the label at the same time.

## Confirmation

`tests/series.test.ts` reads a series and then a single value with the same label. `tests/reuse.test.ts` does it in random orders.
`scripts/planted-bugs.mjs` plants one shared memory.

## Alternatives

- **One memory for both:** a trusted ID in a list would refuse a single value that is found by its label today.
