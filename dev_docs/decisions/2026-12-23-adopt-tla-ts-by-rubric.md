---
created: 2026-12-23
status: accepted
convention: ../verification.md
---

# Adopt tla-ts by a rubric, starting with a manual pilot

> [!NOTE] 2026-12-30: The [overlap experiment](../research/experiments/overlapping-reads/README.md) compared
> Quint again and used tla-ts with deliveries as actions. The [overlap decision](2026-12-30-search-overlapping-reads.md)
> applies the same rubric.

## Context

[tla-ts](https://github.com/aidenybai/tla-ts) model checks TypeScript without a second model to maintain,
which was a main objection to the model checkers
[compared earlier](../research/2026-12-22-read-path-verification/README.md). A
[trial](../research/2026-12-23-tla-ts-trial/README.md) on `session` caught all nine seeded faults. It also
found that the tool can pass after checking nothing, and crashes on this code with four workers. Its authors
call it an early research preview.

`session` is synchronous, and the property test already guards it. The next change to add a new kind of
step is the proposed contract-update operation, which can fall between any two reads.

## Decision

`tests/reuse.test.ts` stays the required check. tla-ts is run by hand, first on the contract-update
operation. It moves from manual use to CI, and from CI to a required check, only by meeting the
[rubric](../verification.md#when-to-use-a-model-checker). It is not a dependency until it runs in CI.

## Consequences

- Good, because a change to the order of calls can get an exhaustive search within stated bounds.
- Good, because an unready tool cannot block a merge or give false comfort in CI.
- Bad, because a manual check can be forgotten.
- Bad, because the harness is a second statement of what `session` promises, and must change with it.

## Revisit when

- The pilot ends. Its result decides whether to continue or stop.
- tla-ts stops calling itself a research preview.
- `session` becomes asynchronous or shares state between concurrent reads. Compare Quint again then,
  because tla-ts runs an `async` function as one step.

## Confirmation

Nothing enforces the manual run. The rubric is in [verification](../verification.md), which a change to
`src/session.ts` already has to follow.

## Alternatives

- **Add it to `just check` now:** the trial's unchanged case alone takes 34 s to 57 s, against 2.7 s for the
  property test when it was added, and a pass depends on an early tool.
- **Ignore it until it matures:** loses the chance to try it on the change that suits it best.
- **Replay every sequence in plain Node:** needs no tool and is the trial's cross-check. It grows much
  faster with depth, because it cannot merge equivalent states.
