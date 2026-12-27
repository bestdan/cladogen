---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Answer as if each shared definition were written out in place

> [!NOTE]
> 2026-12-27: [Parameters](2026-12-27-read-a-shared-parameter-by-its-nearest-description.md) and
> [paths](2026-12-27-refuse-if-a-path-cannot-be-followed.md) are now followed too.

## Context

A publisher can write a definition once and point to it with `$ref`. Cladogen used to skip each one. Moving a field into a shared
definition then stopped every installed app, and a second field with the same label could hide behind a `$ref`, so that a caller got
the wrong value. A host can't always fill in each `$ref` first: 149 of Stripe's 273 GET replies are too large to write out.

## Decision

Cladogen follows every `$ref` in a reply that gives a path inside the document, such as `#/components/schemas/Rainfall`. It gives
the same answer as if the publisher had written each definition out in place, for single values and for lists. A definition used
in two places counts twice. So it is a tie, unless the caller's scope says which one it means.

One pass goes through the reply, and stops at the third visit to a schema that a request could not tell from the first two. Two are
enough to show a tie. The outputs of one read share the pass. Nothing is kept for the next read, because a host can change its
document in place.

Parameters and paths are not followed yet.

## Consequences

- Good, because a publisher can move a definition without stopping the apps that read it.
- Good, because a second match behind a `$ref` is no longer missed.
- Bad, because a definition's title can be too general. If `Rainfall` is used once, under `forecast`, a caller that asks for
  "Rainfall" gets the forecast. The same happens if the definition is written out.
- Bad, because a tie can end. If two days share a definition and the publisher drops one, "Rainfall" becomes the other day's.
- Bad, because an ID on a definition that is used twice in one scope is a repeated ID.

## Revisit when

- One pass takes too long on a phone. [The pull request that added this](https://github.com/bestdan/cladogen/pull/84) gives the
  times that were measured, and says on what.

## Confirmation

`tests/references.test.ts` reads most of its examples twice, once with every definition written out. `tests/reuse.test.ts` puts
shared definitions in its random publications. `scripts/planted-bugs.mjs` plants a mistake for each part of the rule.

## Alternatives

- **Count a shared definition once:** `today` and `yesterday` would look like one field, and Cladogen would have to pick a day.
- **Leave it to the host:** it would repeat what the contract says, some replies are too large, and a host that doesn't do it gets
  no warning.
- **Refuse any reply with a `$ref`:** it closes the gap, but stops reads that work. In four large public APIs, 94% to 100% of GET
  replies have one.
