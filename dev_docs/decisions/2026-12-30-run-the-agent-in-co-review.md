---
created: 2026-12-30
status: accepted
convention: ../verification.md
---

# Run the agent in co-review, and check its result in this repository's CI

> [!NOTE]
> 2026-12-30: a [second round](../research/2026-12-30-test-review-second-round.md) missed the first trial's limit too, because of blocks
> that came late and not because of where the agent runs. [Another rule](2026-12-30-require-test-review.md) has replaced that limit.

## Context

Co-review already runs where agents are signed in. Running the agent in GitHub Actions would need a paid model key in a public
repository. An older co-review can pass without reviewing the tests, so its status alone cannot show that a test review ran.

## Decision

Co-review runs an agent that did not write the change and posts its result on the pull request. This repository's
`test-review` job reads the newest result for the exact head commit and base branch from an account that can push here. It
uses the rules and judge from the base branch. CI checks that the review accounts for the tests it must cover, verifies its
quotations and runs its bug patches using the results of `lost-checks` and `test-integrity`.

## Consequences

- Good, because the model needs no key in this repository and GitHub Actions supplies a check that can gate the merge.
- Good, because a push or a change of base needs a matching review. The job runs again when the result or a prerequisite arrives.
- Bad, because a pull request that needs a review waits if the agent cannot run. Co-review must run again to supply it.
- Bad, because the bug patches come from a comment, so the job that runs them must be read-only. The step that runs them has
  no token and runs last.

## Revisit when

- A second timing trial still misses the limit of the [first](../research/2026-12-30-test-review-trial.md#result) because of where the
  agent runs.

## Confirmation

The [input reader](../../scripts/test-review-inputs.mjs) checks the comment's commit, base and author's permission. The
[`test-review` workflow](../../.github/workflows/test-review.yml) runs the judge, and the
[rerun workflow](../../.github/workflows/test-review-again.yml) starts it again when inputs arrive.

## Alternatives

- **Run the agent in CI.** It would need a paid model key in the public repository.
- **Trust the co-review status.** A version without test review could still pass.
