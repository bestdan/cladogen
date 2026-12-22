# Verifying the read path

[`tests/reuse.test.ts`](../tests/reuse.test.ts) is the contract for anything that changes how
`session` caches, refreshes or learns. It runs random sequences of publications and reads against
one session. After each read it checks what was requested, returned or refused against a fresh
proposal from the same evidence. It never inspects the cache, so a new cache design must pass it
unchanged.

It runs in `just check` with a fixed seed and 300 generated worlds, so CI gives the same result every
time. It searches. It does not prove.

Every world runs twice, because `session` keys its cache differently for the two kinds of proposer.
With the **default** proposer, one binding serves every input value. A **wrapped** proposer gets a
binding for each value, which also lets the test interrupt a proposal or return a bad one. A test
that only wraps `propose` never exercises the default path.

The
[research record](research/2026-12-22-read-path-verification/README.md) states each invariant,
what the search covers and why this method was chosen. It describes a tolerance for two known measures
that both qualify. That is gone, because such a read is now
[refused](decisions/2026-12-22-refuse-ties-between-known-measures.md).

## Search further

Search with a new seed and more worlds before merging a change to `src/session.ts` or
`src/evidence.ts`. 10,000 worlds take a few minutes. Setting `PROPERTY_RUNS` also prints how often
each state was reached with each proposer.

```sh
PROPERTY_SEED=$(date +%s) PROPERTY_RUNS=10000 pnpm test reuse
```

## Replay a failure

A failure prints its `seed`, its `path` and the shortest sequence the search could reduce it to. Pass
both back to run only that sequence:

```sh
PROPERTY_SEED=1 PROPERTY_PATH='112:0:0:1' pnpm test reuse -t 'default proposer'
```

Name the proposer that failed. Without `-t`, the same sequence also runs with the other one.

Both depend on the generators, so they stop working once those change. Keep a sequence worth
keeping by adding it to `examples` in the test.

## Rules

- **Do not weaken the property to fit a cache change.** If a change needs a different contract,
  that is a decision about safety. Record it first.
- **Keep the states reachable.** The test fails if the search reaches any listed state fewer than
  five times. When a change adds a state that matters, add it to `states` and generate it.
- **State expectations as requests, values and refusals.** `counts` and cache keys describe one
  implementation.
- **Check a new part of the property against a mistake it should catch.** The record's
  [seeded faults](research/2026-12-22-read-path-verification/references/seeded-faults.mjs) show how
  to do that without editing `src`.
