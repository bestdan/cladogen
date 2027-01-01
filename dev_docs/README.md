# Developer documentation

New here? Read [why Cladogen exists, and how it works](overview.md), then [project direction](direction.md) for the target
behavior and open questions. The [migration inventory](migration.md) maps the reusable code to its sources and describes current
regression coverage. This directory follows the agent-guidance layout in `dev_docs_layout.md`.

| Location                                      | Contents                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| [overview](overview.md)                       | The reason for the project, a worked example, the design and its limits |
| [usage](usage.md)                             | How a host reads values and handles refusals                            |
| [read failures](read-failures.md)             | Which code each refusal gets, and the rules for changing them           |
| [publisher contract](publisher-contract.md)   | What a publisher must provide, and what is optional                     |
| [promises](promises.md)                       | What Cladogen promises, which only the owner can drop                   |
| [verification](verification.md)               | The checks a change to the read path must pass, and how to run them     |
| [routines](routines/test-tidy-up.md)          | Instructions for a job that an agent does when asked                    |
| [decisions](decisions/README.md)              | Why a choice was made and what would reopen it                          |
| [designs](designs/README.md)                  | Proposed changes, deleted once they land                                |
| [research](research/README.md)                | Dated evidence and the [research index](research/INDEX.md)              |
| [research/experiments](research/experiments/) | Live inputs and harnesses, for the tests, the example and manual checks |

The [transfer audit](research/2026-12-22-transfer-audit.md) explains the failed weather transfer,
why model comparisons were skipped and what a new evaluation would need to establish.

The [independent case kit](research/experiments/independent/README.md) is how a new evaluation is
prepared: what its authors get, how their predictions are checked, and how the frozen runtime is then
run once. The [first run](research/2026-12-22-independent-run/README.md) is recorded with its cases.

## Local exception

The weather experiment is maintained as executable TypeScript because both the example and
the tests consume it. It can change with the runtime. Keep the dated record of the original
evaluation separate so changes to these fixtures cannot change the historical result.

The [overhead harness](research/experiments/overhead/) is live for the same reason: the tests run
it against the current source. Its timing command loads the runtime from a commit, by default the
one first measured, so the
[recorded measurement](research/2026-12-22-unchanged-read-overhead/README.md) does not move with `src`.

The [public API check](research/experiments/public-apis/README.md) is live too. It runs the current source on fixed
copies of real documents, and its expected counts change with `src`. The
[first results](research/2026-12-25-public-api-documents/README.md) are a dated record.

The kit's packet, checker and runner are live again now that the first set has run. That set's cases and
result are a dated record, so the formatter skips them to keep their hashes.

Run `pnpm research-index` after adding a research record. The index groups experiments
under research spikes. The [weather tests](../tests/session.test.ts) track the behavior
of the live fixtures.
