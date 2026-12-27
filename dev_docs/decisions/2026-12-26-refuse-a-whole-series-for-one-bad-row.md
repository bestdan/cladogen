---
created: 2026-12-26
status: accepted
convention: ../read-failures.md
---

# Refuse a whole series for one bad row, and keep the order of the reply

## Context

One row of a long list can break the contract: a value is missing, has the wrong type, or the row isn't an object. A chart with
that row left out looks complete.

## Decision

One bad row refuses the whole read as `invalid_reply`. `target` names the series, and `target.column` the column if there is one to
blame. If every row is good, they are returned in the order of the reply, even if a month is missing between two of them.

## Consequences

- Good, because an app never shows a total that leaves a row out without saying so.
- Good, because the order can mean something, such as a rank, and the app gets it.
- Bad, because one bad row withholds all the good ones. The host still has the reply, so it can read the other outputs from it
  without this series.
- Bad, because an app that joins two series by position gets wrong pairs. The documentation says to join by the key.
- Bad, because Cladogen doesn't know which months to expect. The app has to look for a gap itself.

## Revisit when

- A host needs the good rows of a list with a bad one, and can show that some are missing.

## Confirmation

`tests/series.test.ts` covers each kind of bad row, the order, and a gap. `scripts/planted-bugs.mjs` plants a row that is left out
and rows that are sorted.

## Alternatives

- **Leave the row out, or mark it:** each app would have to check, and one that forgets shows a wrong total.
- **Sort by the key:** listed text has no order that Cladogen knows.
- **Refuse rows that are out of order:** JSON Schema can't say that a list is sorted, so such a reply breaks no promise.
