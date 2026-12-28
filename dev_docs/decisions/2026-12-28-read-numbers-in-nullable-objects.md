---
created: 2026-12-28
status: accepted
convention: ../publisher-contract.md
---

# Return null for the numbers in a report that is null

## Context

A station always sends a report field. It holds either an object with measurements or null. Refusing
the field loses every station's measurements, even when all the reports arrived. Dropping a row
would hide which station sent no measurements.

## Decision

Read numeric outputs through a property that declares exactly one object shape or null. If that
property is null, return null for each requested number inside it. Keep the row, its position and its
other columns. If the object is present, apply each field's own rules. A missing property still
refuses the read. A key that comes back null still refuses the series.

Apply the same rule to a single number outside a list. Listed text still has to return a word
the caller accepts, and a series still needs a list of objects.

## Consequences

- The same request keeps working when a publisher makes a group of measurements nullable.
- A caller that gets null cannot tell whether the report or the measurement was null if both allow it.
- A second object shape still prevents a read, even if the two shapes share a field.

## Revisit when

- A caller needs to tell which object was null, or can accept null for listed text.

## Confirmation

[The regression tests](../../tests/nullable-objects.test.ts) include a plain object between two
nullable ones. The [planted bug](../../scripts/planted-bugs.mjs) lets all three be null.
