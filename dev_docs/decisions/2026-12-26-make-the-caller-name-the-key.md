---
created: 2026-12-26
status: accepted
convention: ../publisher-contract.md
---

# Make the caller name the column that tells the rows apart

## Context

If a list has two rows for one month, a chart shows a wrong total. A publisher's document has no standard way to say which
column is different in every row.

## Decision

The caller names that column in `key`. A reply in which the key repeats or is null is refused as `invalid_reply`. `key: null`
accepts rows that nothing tells apart. Leaving `key` out is `invalid_request`.

## Consequences

- Good, because a list that starts to hold several rows for each month is noticed.
- Good, because an app can join two series by a key that Cladogen has checked.
- Bad, because an app with `key: null` gets no such check.
- Bad, because a list that needs two columns to tell its rows apart, such as a station and a month, can only be read with
  `key: null`.

## Revisit when

- OpenAPI or JSON Schema gets a standard way to declare a key.
- An app needs a key made of several columns.

## Confirmation

`tests/series.test.ts` covers a key that is repeated, null or left out. `scripts/planted-bugs.mjs` plants a mistake for each.

## Alternatives

- **Guess the key** from a name such as `id`: nothing says that such a field is different in every row.
- **Always require a key:** some lists have none, or one that Cladogen can't read yet, such as a date. An app that only adds the
  amounts up doesn't need one.
- **Take a `key` that is left out as none:** an app that joins by month would lose the check through a mistake in its own request.
  [A missing scope](2026-12-25-read-outputs-that-declare-no-scope.md) is refused for the same reason.
