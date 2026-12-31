---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# List reply fields even when they cannot be read

## Context

An app can use a date beside a number or show a field that needs better labels before Cladogen can read it.

## Decision

List fields regardless of whether the ordinary selector can read them. Give scalar entries a `canRead` flag that checks their place against a fresh single-output selection.

## Consequences

The app sees what the contract declares. A path-based display leaves the type and contract-version checks to the app.

## Revisit when

Apps need to know why a field cannot be read, for which `canRead` could come with a failure code, or whether a field can be missing from a reply. The owner has not decided whether what `canRead` says becomes one of [the promises](../promises.md).

## Confirmation

The [inventory tests](../../tests/describe-reply.test.ts) exercise the decision.

## Alternatives

Listing only readable fields would hide dates and other fields. Supporting each kind of field as a read needs its own design.
