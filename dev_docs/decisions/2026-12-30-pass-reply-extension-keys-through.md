---
created: 2026-12-30
status: accepted
convention: ../publisher-contract.md
---

# Pass reply extension keys through as published

## Context

Publishers can use an extension to describe a row identifier or supply display information. Apps need those keys even when Cladogen has no interpretation for them.

## Decision

Put every `x-` key in the entry’s `extra`, including known keys and null values. Use the nearest occurrence along the reference chain and check the non-null branch of a nullable alternative last.

## Consequences

Apps can use new keys without waiting for a library release. They own validation for their own keys.

## Revisit when

A generic consumer needs a common interpretation for a key.

## Confirmation

The [inventory tests](../../tests/describe-reply.test.ts) exercise the decision.

## Alternatives

Validate and explain keys in Cladogen. That would tie every new key to a library release. Omitting known keys would make entries change as Cladogen learned to read them.
