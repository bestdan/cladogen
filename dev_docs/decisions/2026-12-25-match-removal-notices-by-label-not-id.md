---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Match a removal notice by label, not by published ID

## Context

Published IDs are optional, and a new session knows none. So labels have to be enough to match a notice. An old client may
know only the first label an output ever had.

## Decision

A notice lists every label that the output or operation has had, and has no field for a published ID.

## Consequences

- Good, because a notice works the same in a new session and for a publisher without IDs.
- Bad, because the publisher has to keep the full list of labels. A client that knows only a missing one gets `no_match` or
  another refusal.
- Bad, because a caller that reached the output only through an alias catalog does not see the notice.

## Revisit when

- Clients that rely on an alias catalog need to be told about removals.

## Confirmation

`tests/removed.test.ts` matches a notice by an earlier label and by a caller's alias.

## Alternatives

- **List IDs as well:** adds nothing for a caller that matched by label, if every earlier label is listed.
