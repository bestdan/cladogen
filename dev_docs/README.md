# Developer documentation

Follow the agent-guidance layout in `dev_docs_layout.md`. Start with [project direction](direction.md) for the target behavior and open questions. The [migration inventory](migration.md)
maps the reusable code to its sources and describes current regression coverage.

| Location                                      | Contents                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| [read failures](read-failures.md)             | Which code each refusal gets, and the rules for changing them             |
| [verification](verification.md)               | The property every cache change must pass, and how to search or replay it |
| [decisions](decisions/README.md)              | Why a choice was made and what would reopen it                            |
| [designs](designs/README.md)                  | Proposed changes, deleted once they land                                  |
| [research](research/README.md)                | Dated evidence and the [research index](research/INDEX.md)                |
| [research/experiments](research/experiments/) | Synthetic inputs shared by the tests and the optional example             |

The [transfer audit](research/2026-12-22-transfer-audit.md) explains the failed weather transfer,
why model comparisons were skipped and what a new evaluation would need to establish.

The [independent case kit](research/experiments/independent/README.md) is how a new evaluation is
prepared: what its authors get, how their predictions are checked, and how the frozen runtime is then
run once. The cases are [frozen](research/2026-12-22-independent-case-freeze/README.md) but not yet run.

## Local exception

The weather experiment is maintained as executable TypeScript because both the example and
the tests consume it. It can change with the runtime. Keep the dated record of the original
evaluation separate so changes to these fixtures cannot change the historical result.

The [overhead harness](research/experiments/overhead/) is live for the same reason: the tests run
it against the current source. Its timing command loads the runtime from a commit, by default the
one first measured, so the
[recorded measurement](research/2026-12-22-unchanged-read-overhead/README.md) does not move with `src`.

The kit's packet is frozen with the first set, and so is `src` until that set has run. Its checker and
runner may still be repaired. The cases and result will be a dated record.

Run `pnpm research-index` after adding a research record. The index groups experiments
under research spikes. The [weather tests](../tests/session.test.ts) track the behavior
of the live fixtures.
