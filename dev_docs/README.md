# Developer documentation

Follow the agent-guidance layout in `dev_docs_layout.md`. The [migration inventory](migration.md)
maps the reusable code to its sources and describes current regression coverage.

| Directory                                     | Contents                                                      |
| --------------------------------------------- | ------------------------------------------------------------- |
| [research](research/README.md)                | Dated evidence and the [research index](research/INDEX.md)    |
| [research/experiments](research/experiments/) | Synthetic inputs shared by the tests and the optional example |

## Local exception

The weather experiment is maintained as executable TypeScript because both the example and
the tests consume it. It can change with the runtime. Keep the dated record of the original
evaluation separate so changes to these fixtures cannot change the historical result.

Run `pnpm research-index` after adding a research record. The index groups experiments
under research spikes. The [weather tests](../tests/session.test.ts) track the behavior
of the live fixtures.
