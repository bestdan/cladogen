---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Do not read a field if OpenAPI 3.0 ignores what is beside its reference

## Context

In OpenAPI 3.0, a reference
["cannot be extended with additional properties, and any properties added SHALL be ignored"](https://spec.openapis.org/oas/v3.0.4.html#reference-object).
From 3.1 on, that rule no longer covers schemas. A 3.0 publisher that writes `x-scope: Forecast` beside a `$ref` still meant
something by it.

## Decision

If the document is OpenAPI 3.0, or names no version from 3.1 on, a field can't be read if it has a title, `x-scope`, unit or ID
beside its `$ref`. It is compared both with those words and without them.

## Consequences

- Good, because a caller that asks for no scope never gets a value that is marked as a forecast.
- Good, because Cladogen never reads a field by a title that the specification says to ignore.
- Bad, because a 3.0 publisher can't give one use of a definition its own label. None of the four public documents that Cladogen is
  checked on tries to: they are all 3.0, and have nothing beside a `$ref`.

## Revisit when

- A host needs a contract that does this and can't move to 3.1.

## Confirmation

`tests/references.test.ts` reads each case as 3.0, 3.1 and 3.2, and with no version. `scripts/planted-bugs.mjs` plants the mistake
of ignoring the version, and that of ignoring the words.

## Alternatives

- **Ignore the words, as 3.0 says:** a caller could get a forecast with no warning.
- **Treat 3.0 like 3.1:** it reads a field by a title that 3.0 says to ignore.
