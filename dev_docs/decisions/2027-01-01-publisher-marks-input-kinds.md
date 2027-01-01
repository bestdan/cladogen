---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md#describing-inputs-for-a-host
---

# Have the publisher mark each input kind and its agreed form

## Context

A gardening app can hold a garden and know today's date. An operation can take both, but a property
name can change and a date's format alone cannot distinguish a calculation day from a planting date.

## Decision

The publisher marks what the input is. A mark also promises that the input accepts every value in a
form the publisher and the app agree on. A calculation that needs a garden with a soil zone uses
a different mark if a garden of the first kind can lack it.

## Consequences

A publisher can change a name or wording without changing the mark. Publisher and app have to agree
on the kind and the form. The wrong mark can make the app send the wrong value.

## Revisit when

A cooperating publisher and app share a kind but cannot agree on a form that supports their operations.

## Confirmation

The watering example in [the input tests](../../tests/describe-inputs.test.ts) exercises the choice by kind.
Publishers test how they apply their marks.

## Alternatives

Names and titles can change. A reference to a shared definition would change meaning when inlined.
`x-identity` addresses one element in a scope, while an operation can take two inputs of the same kind.
