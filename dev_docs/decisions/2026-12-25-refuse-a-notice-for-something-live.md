---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Refuse a contract whose removal notice describes something live

> [!NOTE]
> 2026-12-25: Text counts as live even if it cannot be read, because its label and scope
> [already name it](2026-12-25-give-the-type-in-a-notice-for-text.md). Numbers are unchanged.

## Context

A notice and a live output can both fit a request. Either the value came back and the notice was left behind, or another
value took over the label. In the second case, returning the live value would be wrong. The contract does not say which it is.

## Decision

The read is refused as `invalid_publication`, whether one live match fits or several. The same holds for an operation. A
live output fits if it could be selected: its label or known ID, scope, unit and type are all right. So a forecast does not
conflict with a notice for the observation, and a POST does not conflict in a read that Cladogen makes.

## Consequences

- Good, because a new field that takes a removed output's label is refused, where it used to be returned.
- Good, because the refusal names the party that can fix it.
- Bad, because a notice left behind by mistake blocks a read that would work without it, until the publisher corrects the
  contract.
- Bad, because operations that share a label also share its notice. So do outputs that share a label and unit and
  declare no scope. Removing one blocks the other until it gets a label of its own.

## Revisit when

- Publishers often leave notices behind when they bring a value back.

## Confirmation

`tests/removed.test.ts` covers one and two live matches, a match by known ID, and live operations. `tests/reuse.test.ts`
checks that no read covered by a notice ever returns a value.

## Alternatives

- **Return the live value:** ignores the only evidence that the label was reused.
- **Report `removed`:** tells the client to do without a value because of a publisher's mistake.
