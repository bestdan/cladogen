---
created: 2026-12-26
status: accepted
convention: ../read-failures.md
---

# Learn the IDs of single values, columns and keys apart

## Context

When a read finds a value by its label, a session remembers the ID beside it, and uses that ID later if the label changes. A column
and a single value can ask for the same label, scope, type and unit. If both used one memory, a series could teach an ID that then
changes what a single value returns, or gets it refused. A caller that never asks for a series could not be affected, but one that
adds a series would change its other reads.

A key has the same problem with the other columns. It is looked for [in one list](2026-12-26-look-for-the-key-beside-the-other-columns.md),
so it matches although other lists have a "Month" too. If its ID then counted for every column, a later request for "Month" without
a key would get that list, not `ambiguous_match`.

## Decision

A session keeps three memories: one for single values, one for the keys of series, and one for their other columns. None uses the
IDs of another.

## Consequences

- Good, because adding a series to an app changes no read of a single value.
- Good, because reading one list by its key never settles a later tie between that list and another.
- Bad, because a value that moves from a list to a single field is not recognized by its ID. Its label must still match.
- Bad, because an ID that a publisher gives to both a key and another column, in two scopes, is not reported as a contradiction.

## Revisit when

- Publishers move values between a list and a single field, and change the label at the same time.

## Confirmation

`tests/series.test.ts` reads a series and a single value with the same label, and a list by its key before a request that ties.
`tests/reuse.test.ts` mixes series and single values in random orders. `scripts/planted-bugs.mjs` plants a shared memory for each.

## Alternatives

- **One memory for both:** a trusted ID in a list would refuse a single value that is found by its label today.
