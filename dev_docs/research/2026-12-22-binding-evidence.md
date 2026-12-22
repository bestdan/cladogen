---
created: 2026-12-22
question: "When could earlier clients recover a read after an API change?"
feeds:
---

# Evidence from earlier binding experiments

## Question

When could earlier clients recover a read after an API change?

## Method

On December 22, 2026, we compared the archived reports and synthetic controls listed in the
[migration inventory](../migration.md) at source commit
`3bc39d6b628c43eb94169ca826b286146c96b6d2`. We checked the SHA-256 digests of the archived
decisions and score directly from Git. We did not rerun the consumed pilot.

## Findings

### Exact wording and stable identifiers

The earlier projection baseline refused all 14 solvable attempts across seven cold and repair
cases. Exact wording blocked proposals and the held-out contracts supplied no measure IDs.
This evidence cannot establish the benefit of prior bindings, semantic IDs, different ranking
or AI.

### Cooperative pilot

The cooperative pilot at `683e7cc3c8414c45f5ad51a15557b118d09d71ca` **failed**. All 24 setup
reads succeeded. Installed transfer met 12/12 graded positive expectations and 2/5 complete
refusal expectations. All three misses stopped before dispatch. Interval reassignment, a breaking
measure version and a paired path move missed their locked expectations. Seven installed grades
were incomplete, making a pass impossible. Only two of twelve mandatory contrasts discriminated.
Cold diagnostics met 13/13 positives and 1/5 refusals with six incomplete grades. The cold results were scored separately.

The archived decisions and score under `experiments/bindings/evaluation/records` have these
SHA-256 digests, verified by reading the pinned blobs.

| File           | SHA-256                                                            |
| -------------- | ------------------------------------------------------------------ |
| decisions.json | `f1b4871a74d89286c8000ce1c9425a1747ab41c73e099b7bce66aa38a5fa5b64` |
| score.json     | `4fbd96eaceb4fb965ea634c410a668992703253c22b16af1eb419b32ddf69907` |

### Development controls

Exposed development controls showed that stable IDs helped after rewording and distinct placements
needed scope. Fuzzy retrieval could suggest unsupported matches. Publisher aliases recovered
three controls and six declined without usable help. These results do not change the frozen grade.

The separate December 19 binding-cache model explored 5,334 distinct states and caught a planted
cross-revision reuse bug. It modeled a protocol. Its results do not verify this implementation.

## Feeds

No design or decision cited this record at the time of writing.
