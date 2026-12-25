# Migration inventory

Credit for the original binding experiments belongs to the contributors of the predecessor client at
`3bc39d6b628c43eb94169ca826b286146c96b6d2`. The external proof of concept remains independent.
The paths below identify source history only. No source checkout is needed.

| Source at the pinned commit                                                                                           | Treatment                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `experiments/bindings/{contract,engine,evidence,propose,session,catalog}.ts`                                          | Adapted in `src`. JSON snapshots, explicit Map and Set copies and UTF-8 counting replace host-specific globals. |
| Binding publication builders, `client/{installed,requirement}.ts`, `publications.ts` and single-result install helper | Moved to [weather fixtures](research/experiments/weather/) for offline development.                             |
| `tests/bindings/{engine,fixtures,session}.test.ts` and `keys.ts`                                                      | Ported synthetic controls with independent expected requests and responses.                                     |
| Weather gauge alias from `experiments/bindings/definitions.ts`                                                        | New catalog and portability controls in `tests/catalog.test.ts`.                                                |
| `experiments/adaptive/README.md`, binding README and `evaluation/RESULTS.md`                                          | [Historical findings](research/2026-12-22-binding-evidence.md).                                                 |
| Frozen intake, grading, private cases, execution tooling, archives and domain-specific comparisons                    | Remain at source. The single attempt is consumed. Never execute it again.                                       |

## Design and research coverage

The [project direction](direction.md) describes the reusable goal. The
[transfer audit](research/2026-12-22-transfer-audit.md) supplements the original score summary.
The source studies explored a wider system than this library implements.

| Source material                                                    | What carries forward                                                                                                            | What stays outside the library                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Adaptive client overview, API proposal and reviews                 | Separate caller intent, mappings bound to one contract version and justification. Compare discovery with repair.                | Host UI, rollout policy and device budgets                              |
| Contract evolution and publisher surveys                           | Resolve the current snapshot directly. Distinguish wire names, stable meanings and scoped occurrences.                          | Generator-specific integrations and migration services                  |
| Semantic types, views, customization, sync and presentation survey | Preserve qualifiers across a read and a saved choice. Treat access, layout changes and semantic validity as separate decisions. | Rendering, persistence, personalization and account state               |
| Binding-cache model and mutation study                             | Reject unknown contract versions, discard stale replies and revalidate before reuse.                                            | Model files, mutation harness and claims of implementation verification |
| Projection and observation transfer reports                        | Separate verifier failure from search failure. Check the independence of reference observations.                                | Provider captures, refresh commands and domain-specific scoring         |
| Repeated measures, strategy controls, catalog and pilot protocols  | Compare metadata levels on identical inputs. Separate diagnostic runs, primary outcomes and costs.                              | Consumed cases, private grading material and execution scripts          |

## Current regression coverage

The local weather suites exercise discovery, permission changes, ambiguous roles, alias withdrawal,
contract version races, scope conflicts, malformed replies and fresh values on reuse. All fixtures are
exposed. Passing these tests gives no new held-out estimate. Any future evaluation needs new
independent cases and complete expectations before execution.
