---
created: 2026-12-30
status: accepted
convention: ../verification.md
---

# Require a random search of overlapping reads and run tla-ts by hand

## Context

An ordering fault can silently return a wrong value. The
[prototype comparison](../research/experiments/overlapping-reads/README.md) planted thirteen faults. The random search and
tla-ts each caught thirteen. Quint caught the five that its model represented. The comparison used bounded prototype
worlds.

## Decision

Require the random search in `tests/overlap.test.ts` against the runtime. For changes to the overlap rule, run tla-ts by
hand on a small world with deliveries as actions. Keep the
[existing rubric](2026-12-23-adopt-tla-ts-by-rubric.md) for adopting tla-ts in CI.

## Consequences

- The regular check searches many delivery orders without a new tool dependency. The manual check explores every order
  within its bounds against code.
- Random orders can miss a rare combination. The manual check can be forgotten, and adapting its harness takes work as
  operations and timing change.

## Revisit when

- The property misses an ordering fault that a model checker catches, or the harness grows too costly to keep in step.
- The manual check meets the rubric for a CI pilot.

## Confirmation

`just check` runs the [overlap property](../../tests/overlap.test.ts). The [verification guide](../verification.md#when-to-use-a-model-checker)
describes the manual check. The prototype results do not establish what a model checker would find on today's runtime.

The build's pull requests report that tla-ts also ran on the runtime.
[PR #125](https://github.com/bestdan/cladogen/pull/125) reports a pass in six small worlds, with 1,003 states in the main one.
[PR #132](https://github.com/bestdan/cladogen/pull/132) reports 908 cancellation states through depth 14, on a commit from
before its review's fixes and not run again. Neither harness was committed, and neither run covers today's runtime.

## Alternatives

- **Use Quint for the required search.** It would check a separate model, which needs its own updates and cannot catch a
  difference between that model and the runtime.
- **Make tla-ts required now.** The existing rubric still calls for evidence from manual use and a CI pilot.
