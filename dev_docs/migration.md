# Migration inventory

Source attribution belongs to the contributors of bestdan/finplan-native at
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

## Current regression coverage

The local weather suites exercise discovery, permission changes, ambiguous roles, alias withdrawal,
revision races, scope conflicts, malformed replies and fresh values on reuse. All fixtures are
exposed. Passing these tests gives no new held-out estimate. Any future evaluation needs new
independent cases and complete expectations before execution.
