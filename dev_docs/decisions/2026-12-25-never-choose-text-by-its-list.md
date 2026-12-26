---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# A list can refuse a text field, but never choose one

## Context

Two outputs with one label and scope are told apart by their units, so a caller that asks for `mm` never gets inches. Two
text fields could be told apart by their lists in the same way. But a unit has to be equal, while two lists would need only
one word in common, and lists change more often. Suppose one field renames `final` to `approved`, and another field with the
same label lists `final`. Choosing by list would switch to that other field without warning.

## Decision

Two text fields with one label and scope are a tie, whatever they list. It is refused as `ambiguous_match` before the call.
As for a number, an ID the session already knows settles it. The list is compared only after that. Text and a number with one
label are no tie, because the type tells them apart.

## Consequences

- Good, because no change to a list can switch a read to another field.
- Good, because this can be loosened later without breaking anyone.
- Bad, because a publisher with two such fields must give each its own label.

## Revisit when

- Publishers that cooperate often cannot give two such fields different labels or scopes.

## Confirmation

`tests/text.test.ts` puts text with each kind of list, and with none, beside text that can be read.
`tests/reuse.test.ts` generates such pairs, and lets a known ID settle some of them.

## Alternatives

- **Choose the field whose list fits, as a unit does for numbers:** consistent, and refuses less, but one shared word is weak
  evidence.
