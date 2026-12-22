# Migration inventory

Source attribution belongs to the contributors of bestdan/finplan-native at
`3bc39d6b628c43eb94169ca826b286146c96b6d2`. The external proof of concept remains independent.
The paths below identify source history only. No source checkout is needed.

| Source at the pinned commit                                                                                           | Treatment                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `experiments/bindings/{contract,engine,evidence,propose,session,catalog}.ts`                                          | Adapted in `src`. JSON snapshots, explicit Map and Set copies and UTF-8 counting replace host-specific globals. |
| Binding publication builders, `client/{installed,requirement}.ts`, `publications.ts` and single-result install helper | Extracted to `experiments/weather` for offline development.                                                     |
| `tests/bindings/{engine,fixtures,session}.test.ts` and `keys.ts`                                                      | Ported synthetic controls with independent expected requests and responses.                                     |
| Weather gauge alias from `experiments/bindings/definitions.ts`                                                        | New catalog and portability controls in `tests/catalog.test.ts`.                                                |
| `experiments/adaptive/README.md`, binding README and `evaluation/RESULTS.md`                                          | Historical findings summarized below.                                                                           |
| Frozen intake, grading, private cases, execution tooling, archives and domain-specific comparisons                    | Remain at source. The single attempt is consumed. Never execute it again.                                       |

## Historical evidence

The earlier projection baseline refused all 14 solvable attempts across seven cold and repair
cases. Exact wording blocked proposals and the held-out contracts supplied no measure IDs.
This evidence cannot establish the benefit of prior bindings, semantic IDs, different ranking
or AI.

The cooperative pilot at `683e7cc3c8414c45f5ad51a15557b118d09d71ca` **failed**. All 24 setup
reads succeeded. Installed transfer met 12/12 graded positive expectations and 2/5 complete
refusal expectations. All three misses stopped before dispatch. Interval reassignment, a breaking
measure version and a paired path move missed their locked expectations. Seven installed grades
were incomplete, making a pass impossible. Only two of twelve mandatory contrasts discriminated.
Cold diagnostics met 13/13 positives and 1/5 refusals with six incomplete grades. Keep them separate.

The archived decisions and score under `experiments/bindings/evaluation/records` have these
SHA-256 digests, verified by reading the pinned blobs.

| File           | SHA-256                                                            |
| -------------- | ------------------------------------------------------------------ |
| decisions.json | `f1b4871a74d89286c8000ce1c9425a1747ab41c73e099b7bce66aa38a5fa5b64` |
| score.json     | `4fbd96eaceb4fb965ea634c410a668992703253c22b16af1eb419b32ddf69907` |

Exposed development controls showed that stable IDs helped after rewording and distinct placements
needed scope. Fuzzy retrieval could suggest unsupported matches. Publisher aliases recovered
three controls and six declined without usable help. These results do not change the frozen grade.

The separate December 19 binding-cache model explored 5,334 distinct states and caught a planted
cross-revision reuse bug. It modeled a protocol. Its results do not verify this implementation.

## Current regression coverage

The local weather suites exercise discovery, permission changes, ambiguous roles, alias withdrawal,
revision races, scope conflicts, malformed replies and fresh values on reuse. All fixtures are
exposed. Passing these tests gives no new held-out estimate. Any future evaluation needs new
independent cases and complete expectations before execution.
