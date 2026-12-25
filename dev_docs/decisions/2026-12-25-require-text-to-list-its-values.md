---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Text is read only if the publisher lists its values

## Context

The caller lists the values it can handle, so a reply could be checked against that list alone. Then nothing would be
compared before the call, and any text field that takes the label would do.

## Decision

The publisher lists every value the text can hold, in `enum`, or in `const` if there is only one. Text without one list of
nothing but text is refused, as a number without a unit is. So is text that may be null, that states a unit, or that has a
schema such as `anyOf` beside its list, because each could say something the list does not.

Text that is refused is [still compared](2026-12-23-compare-what-is-not-read.md), so beside text with the same label and
scope it is a tie.

## Consequences

- Good, because a publisher that replaces the list with another is noticed before the call.
- Good, because an amount written as text, such as `"13.5"` in `mm`, never loses its unit.
- Good, because it can be allowed later without breaking anyone, and the reverse is not true.
- Bad, because a field such as a currency code stays unreadable while the publisher describes it only as text.

## Revisit when

- Cladogen reads [free text](2026-12-25-read-kinds-of-field-in-stages.md).
- Publishers commonly list text that may also be null. A caller could then list `null` among its values.

## Confirmation

`tests/text.test.ts` covers each form that is refused, alone and beside text that can be read.

## Alternatives

- **Check the reply against the caller's list alone:** the label would be the only evidence before the call.
