---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md#describing-inputs-for-a-host
---

# Pass input marks through as extension keys

## Context

Publishers can state what a value is in OpenAPI extensions. An app and publisher can use the same
extension to agree on forms such as a garden or a calculation day.

## Decision

Cladogen copies every `x-` key to `extra`. The app decides what a mark means. A guide can show a mark
such as `x-input-kind` as an example.

## Consequences

Publishers can choose their own keys and kinds. Cladogen cannot detect a misspelled mark. The app sees
a value it does not know how to fill.

## Revisit when

A library behavior needs to interpret a shared publisher extension to list inputs correctly.

## Confirmation

The [input tests](../../tests/describe-inputs.test.ts) check nearest extension values and copying.

## Alternatives

A standardized kind key would add a convention without any Cladogen behavior to enforce it.
