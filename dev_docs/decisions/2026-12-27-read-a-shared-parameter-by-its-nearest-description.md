---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Read a shared parameter by its nearest description

## Context

A publisher can write a parameter once and point to it with `$ref`. Cladogen refused every read of an operation that did. A
parameter's label is its `description`. From OpenAPI 3.1 on, a `description` beside the `$ref`
[replaces the definition's](https://spec.openapis.org/oas/v3.1.1.html#reference-object). OpenAPI 3.0
[says to ignore it](https://spec.openapis.org/oas/v3.0.4.html#reference-object). No version lets anything else be there, except a
`summary` in 3.1.

## Decision

Cladogen follows the `$ref` of a parameter and of its schema, and answers
[as if each were written out in place](2026-12-27-answer-as-if-definitions-were-written-out.md).

- **A `description` beside a parameter's `$ref`** is its label from 3.1 on. An input that asks for the replaced one is refused. In
  OpenAPI 3.0, or if the document names no version, such a parameter can't be filled. Both descriptions are compared in every version.
- **An `x-identity` beside it** means that the parameter can't be filled, in any version. If it differs from the definition's, both
  IDs are compared.
- **Anything else beside it, except words and `x-` keys,** refuses every read of the operation as `invalid_publication`. So does a
  parameter that can't be followed, because it may be required, or be what an input names.
- **A schema that can't be followed** refuses the read only if the parameter is required or an input names it. Its name, label and ID
  can be seen without the schema. So an input that matches nothing is refused as `no_match`, and not as `invalid_publication`.
- **A schema with a limit beside its `$ref`,** such as `minLength`, belongs to a parameter that can't be filled.

These rules are for a call that Cladogen makes. If the host makes it, nothing in the operation's parameters can refuse the read.

## Consequences

- Good, because a publisher can move a parameter without stopping the apps that fill it.
- Good, because no replaced label is silently taken for another parameter's.
- Bad, because a publisher that uses 3.0 can't give one use of a shared parameter its own label.

## Revisit when

- A host needs a contract that puts an ID beside the `$ref` of a parameter.

## Confirmation

`tests/shared-paths.test.ts` reads what is beside a `$ref` as 3.0, 3.1 and 3.2, and with no version. `scripts/planted-bugs.mjs` plants a
mistake for each rule.

## Alternatives

- **Ignore a `description` in 3.0:** the publisher plainly meant something by it, so the input could be sent as the wrong thing.
- **Accept either description:** a caller could fill a parameter that this operation uses for something else.
