---
created: 2026-12-22
question: "Which verification method should guard the read path before the binding cache changes what it reuses?"
feeds: ../../decisions/2026-12-22-refuse-ties-between-known-measures.md
---

# Verifying the read path before changing binding reuse

## Question

Which verification method should guard the read path before the binding cache changes what it reuses?

The planned change stops keying cached bindings on input values, so one binding serves reads of
different stations. A mistake there can break a safety claim in a sequence of reads that no example
test covers.

## Answer

Adopt stateful property testing of the real code with fast-check. The check the cache change must keep
passing is [`tests/reuse.test.ts`](../../../tests/reuse.test.ts), unchanged. It adds 2.7 s to
`just check`, passes on the current code, accepts a correct value-free cache key and catches ten
seeded mistakes.

The strict form of the reuse claim is **false today**. When two measures the session already knows
both qualify, a cached binding and a fresh proposal can choose different ones, and `validate` accepts
either. [Finding 1](#finding-1-two-known-measures-can-both-qualify) has the sequence. Decide what
should happen there before the cache change, because that change alters which one is returned.

## Method

On December 22, 2026, at commit `9a2e5d5`, we read all of `src`, stated the invariants, and compared
methods using the vendors' current documentation. We built one prototype, the property test. **Every
other method was evaluated on paper only.** We installed none of the other tools.

The prototype was then run four ways: with the committed settings, against ten seeded mistakes, for
50,000 worlds with another seed, and over every small world in a bounded set. A _world_ is a few
contracts for each of two providers, two request shapes, and up to 30 publications and reads. Times are
from a 12-core Linux machine running Node 24.20.

## The invariants

Each is stated as something a host or provider can observe.

| Invariant         | Statement                                                                                                                                                                                                                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Authorization** | A read dispatches at most once. It does so only if the caller permits the provider at the start and just before dispatch, the caller has not changed, the latest discovery succeeded, and `validate` accepts the request against that publication and that provider's history.                            |
| **Drift**         | No value is returned from a reply whose revision differs from the one the request was validated against.                                                                                                                                                                                                  |
| **Learning**      | Only a read that returned values adds to history. It adds what its own binding identified.                                                                                                                                                                                                                |
| **Isolation**     | One provider's history never affects a read from another.                                                                                                                                                                                                                                                 |
| **Reuse**         | A read is accepted exactly when a fresh proposal from the same evidence would be. If the evidence leaves one choice, the request and values are the fresh proposal's. If several known measures qualify, they are those of one that `validate` accepts. A refusal names a fault that the read really has. |

_Evidence_ means the caller's requirement, the publication last discovered, and the history from
decoded reads of that provider.

Four of the candidate statements needed correcting to be true:

- **"The provider's currently held revision" is the last one discovered, not the live one.** A session
  may dispatch against a revision the provider has since replaced. That is by design. The Drift
  invariant protects the result.
- **"Only a decoded read adds to history" holds for history, but not for the cache.** A refresh
  rewrites the meanings stored with an entry without decoding anything. Those meanings only decide
  whether the entry is a hit.
- **"The same accept or refuse decision" does not extend to the refusal code.** When a read has two
  faults, such as an unsafe path input and an incompatible output, which is met first depends on
  what was cached. The code must still name one of them.
- **"The same request" does not hold when known measures tie.** See finding 1.

The comparison is with the built-in proposer. A custom proposer that depends on input values is
consulted only on a miss, so its bad proposal can cause a refusal in one read and not in a later one.
The property allows an `invalid_proposal` refusal only if the proposer was consulted during that read.

## Findings

[`references/findings.mjs`](references/findings.mjs) replays both sequences.

### Finding 1: two known measures can both qualify

This is a counterexample to the strict reuse claim, on unmodified code:

| Step | Action                                                                             | Result                                   |
| ---- | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| 1    | Read `S17`, observed and forecast. The two measures have the same label.           | `observed.rain` and `forecast.outlook`   |
| 2    | The provider publishes the second measure under the observed scope, listed first.  |                                          |
| 3    | Read `S17`, observed                                                               | `stale_reply`. The entry is revalidated. |
| 4    | Read `S17`, observed                                                               | `observed.rain`, from the cached binding |
| 5    | Read `S18`, observed. The new input value misses the cache, so a proposal is made. | `observed.twin`                          |

Steps 4 and 5 ask the same question about two stations, at one revision, and get different measures.
Nothing reports the ambiguity. In `authorize` ([`src/engine.ts`](../../../src/engine.ts)) more than one
candidate is refused only when the match rests on a label. Two candidates known by different IDs both
pass. `propose` then takes whichever the publication lists first.

No shorter sequence shows a cached binding differing from a fresh proposal. Three reads are needed,
as in steps 1, 3 and 4. An exhaustive run found none in 57,344 worlds of one or two reads, and 80 in
294,912 worlds of three.

The [project direction](../../direction.md) asks for "a unique justified mapping", or a refusal before
dispatch. This behavior accepts one that is not unique. The property tolerates it, by allowing any
binding that `validate` accepts, because this research does not change `src`.

**It matters to the cache change.** With values out of the key, step 5 would reuse the binding from step
4 and return `observed.rain`. The two stations would agree, but the choice would depend on which contract
the session saw first.

### Finding 2: a sibling read can make a working read refusable

A contract has an observed measure in millimetres with no ID, and one in inches with an ID, both under
the same label. A millimetre read succeeds. An inches read succeeds and teaches its ID. The same
millimetre read is then refused as `incompatible_definition`, at the same revision, because the known ID
takes precedence over the label before units are compared.

The refusal is safe and does not break an invariant. It matters here because it is the one generated
state in which history reverses a decision while the publication stays the same. A cache that skipped
validation on a hit would return a value there. The final `validate` before dispatch is what prevents it.

## Comparison of methods

| Method                             | What a pass means                                                   | Checks the code?                | What keeps it in step                                  | Tooling and CI cost                                            |
| ---------------------------------- | ------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| **fast-check**, random sequences   | No failure in the sequences that were run                           | Yes                             | Nothing to keep: it runs `src`                         | Two dev packages, 2.7 s (measured)                             |
| **Exhaustive small worlds**        | No failure in any world within the bounds                           | Yes                             | Nothing to keep                                        | No tool. 381 s for 352,256 worlds (measured)                   |
| **TLA+ with TLC**                  | The invariant holds in every reachable state of a finite model      | No, a model of `session`        | Hand maintenance, or replaying traces against the code | Java 11 or later. A new language                               |
| **Quint**                          | As TLC, or up to a step bound with Apalache                         | No, a model of `session`        | Trace replay, with a driver to write                   | An npm package, plus JDK 21 or later to verify. A new language |
| **Alloy**                          | No counterexample within the chosen scope                           | No, a model                     | Hand maintenance                                       | Java. A new language                                           |
| **Dafny**                          | The contract holds for every input, given its assumptions           | No, a rewrite of `validate`     | Generated JavaScript would have to replace `src`       | .NET toolchain, proof upkeep                                   |
| **LemmaScript** (to Dafny or Lean) | As Dafny, for annotated TypeScript                                  | A translation of the TypeScript | Regenerated from `src` in CI                           | A tech preview, plus Dafny or Lean. Annotations are comments   |
| **Lean**, written by hand          | The theorem holds for every input to the model                      | No, a model of `validate`       | Hand maintenance                                       | Lean toolchain, the most proof work                            |
| **Z3**, encoded by hand            | The solver found no violation of the encoding, if it answers at all | No, an encoding of `validate`   | Hand maintenance                                       | An npm package                                                 |

The costs of the untried tools are what their documentation requires. We did not measure CI time for any
of them. "Hand maintenance" and the proof effort are our judgment.

### Property testing

fast-check generates sequences and shrinks a failure to a short one. Its guide says a model should be a
simplified version of the system, and warns against
["testing the code by comparing it to itself"](https://fast-check.dev/docs/guides/model-based-testing/).
A failure [replays from its seed and path](https://fast-check.dev/docs/get-started/quick-start/read-test-reports/).
We use an array of steps instead of its `commands` helper. Every step is valid in every state, so the
helper's precondition checks are not needed, and `commands` requires a separate
[replay path](https://fast-check.dev/docs/guides/model-based-testing/#replay-model-based-tests).

fast-check is MIT licensed, and its repository had commits two days before this record. We use 4.11.1:
`~4.11.1` in `package.json`, fixed by the lockfile.
Version 5.0.1 was five days old and [drops CommonJS](https://github.com/dubzzz/fast-check/pull/7325).
We tried it, and this repository's Jest setup could not load it.

### Model checking a specification

[TLC](https://docs.tlapl.us/using:tlc:start) enumerates the states of a finite model and
[needs Java 11 or later](https://github.com/tlaplus/tlaplus#readme).
[Quint](https://quint.sh/docs/model-checkers) offers TLC, or Apalache, which is bounded to 10 steps by
default, and [verifying needs JDK 21 or later](https://github.com/quint-co/quint/blob/main/docs/content/docs/getting-started.mdx).
[Alloy](https://alloy.readthedocs.io/en/latest/language/commands.html#scopes) models are always bounded,
to three of each top-level signature by default.

All three check a model. Quint's documentation is direct about the gap: even with a correct model,
["there could still be problems in the code"](https://quint.sh/docs/model-based-testing). Its remedy is to
replay generated traces against the implementation, and its own library for that targets Rust.

What makes these tools worth their cost is concurrency, where the interleavings are too many to
enumerate by hand. `session` is synchronous, so its only interleavings are callbacks into the host during
discovery and proposal. The property already exercises those. A model would also have to restate the
matching rules, where both findings above arise.

An earlier [model of the binding cache](../2026-12-22-binding-evidence.md#development-controls) explored
5,334 states and caught a planted fault. That record notes its results do not verify this implementation.

### Proving `validate`

- **Dafny** can compile to JavaScript, but contracts on external code are
  ["assumed to hold"](https://dafny.org/latest/DafnyRef/DafnyRef). Proving this library's `validate` would mean
  replacing it with generated code.
- **LemmaScript** is the only option we found that starts from TypeScript. Its annotations are comments, so
  they would not change runtime behavior. It [calls itself a tech preview](https://github.com/midspiral/LemmaScript#readme).
  It also [proves every `throw` unreachable](https://github.com/midspiral/LemmaScript/blob/main/MODEL.md),
  and `validate` refuses by throwing. Using it would first mean rewriting refusals as return values.
- **Z3** warns that [quantifier reasoning is undecidable](https://microsoft.github.io/z3guide/docs/logic/Quantifiers/).
  Uniqueness over a publication's fields needs quantifiers or a size bound, over strings and nested
  records.

A proof of `validate` would not cover the cache change, which is in `session`.

## The prototype

The test drives a real `session`. After each read it computes the expected result and compares requests,
values and refusals. It covers all five invariants, because one comparison checks them together.

### Why the oracle is independent enough

- **Its history is its own.** It records history only from reads that returned values, using the binding
  those values reveal. Each reply contains numbers never used before, so a value identifies the reply and
  field it came from. A stale value cannot pass as a fresh one.
- **Its publication is its own.** It is the last one the session was given, and is forgotten as soon as a
  discovery fails.
- **It has no cache.** It calls `propose` and `validate` afresh for each read.
- **Accepted reads are also checked against literals.** The true request and field for each contract come
  from the evaluator's keys and owe nothing to the library. Contracts with tied measures are exempt from
  the field check.

**What it shares with the code under test is `propose`, `validate` and `evidence`.** A mistake there that
wrongly refuses, or that wrongly accepts but still finds the right field, is invisible to this property. The
example tests cover those rules.

### Seeded mistakes

[`references/seeded-faults.mjs`](references/seeded-faults.mjs) applies each mistake to a throwaway copy of
the compiled library. The last two columns give the first world that fails, for the committed seed and
across seeds 1 to 5.

| Invariant     | Mistake                                                     | Committed seed | Seeds 1–5 |
| ------------- | ----------------------------------------------------------- | -------------- | --------- |
| Reuse         | Key omits input values, and a hit resends the first request | 3              | 3–5       |
| Reuse         | Key is the output label alone                               | 1              | 1         |
| Reuse         | Refresh restamps entries without revalidating them          | 3              | 3–9       |
| Reuse         | A hit skips the validation before dispatch                  | 1 (pinned)     | 1         |
| Authorization | Permission is checked only when the read starts             | 8              | 4–19      |
| Authorization | A failed refresh leaves the old publication usable          | 11             | 6–14      |
| Drift         | Any reply that names a revision is accepted                 | 2              | 2         |
| Learning      | History is updated before the revision is compared          | 11             | 4–56      |
| Learning      | History is updated before the reply decodes                 | 113            | 4–178     |
| Isolation     | Every provider shares one history                           | 3              | 3–4       |

Two controls must pass, and do: no change, and **a correct cache key that omits input values**. The second
shows that the property allows the intended change. It also passed 50,000 worlds.

"A hit skips the validation" is caught only through the state in finding 2. Before that state was pinned as
an explicit example, random search needed between 131 and 1,418 worlds to reach it, depending on the seed.

### How often each state is reached

Counts are reads, not worlds. The test fails if a state marked † is reached fewer than five times.

| State                                                  | 300 worlds, in CI | 50,000 worlds |
| ------------------------------------------------------ | ----------------- | ------------- |
| Reused a binding †                                     | 611               | 97,410        |
| Reused a binding after drift †                         | 17                | 2,848         |
| Reused a binding a fresh proposal would not choose     | 2                 | 233           |
| Read again with another input value †                  | 658               | 107,891       |
| Returned to an earlier revision †                      | 10                | 1,051         |
| Read a moved contract, with renamed parameters †       | 784               | 123,592       |
| Read one provider after learning another †             | 702               | 121,383       |
| Only history allowed the read †                        | 79                | 10,957        |
| Only history refused the read †                        | 65                | 9,367         |
| Drift withheld a reply †                               | 166               | 27,226        |
| Refresh failed after drift †                           | 6                 | 1,962         |
| Discovery failed before dispatch †                     | 75                | 11,221        |
| Decode failed †                                        | 155               | 26,887        |
| Permission withdrawn between reads †                   | 72                | 12,596        |
| Permission revoked during a read †                     | 68                | 15,278        |
| Caller mutated during a read †                         | 98                | 15,078        |
| Value-sensitive proposal refused, `invalid_proposal` † | 179               | 24,253        |
| `ambiguous_match` †                                    | 62                | 9,416         |
| `incompatible_definition`: scope, unit or version †    | 869               | 153,668       |
| `invalid_publication` †                                | 106               | 16,558        |
| Malformed contract, unexpected exception †             | 132               | 21,430        |

### Cost

`pnpm check` took a median of 7.73 s before and 10.47 s after, over seven alternating runs of each in clean
clones. **That adds 2.7 s**, of which 2.1 s is the test and the rest is compiling and linting two more files.

## What is proved, searched and assumed

- **Proved:** nothing, in the sense of a formal proof.
- **Searched exhaustively, within bounds:** all 352,256 worlds of up to three reads of one provider. They cover
  every ordered pair of 32 contracts, four second request shapes, and at most one publication between reads. They
  exclude outages, failed decodes, revocation, moved contracts and varying inputs.
- **Searched at random:** 300 worlds in CI and 50,000 once, with all the states above.
- **Inferred from reading the code:** reuse and fresh proposal cannot differ in whether they accept, only in
  which tied candidate they choose. The candidates `validate` considers do not depend on the proposed binding,
  and it always runs before dispatch. The search agrees with this.
- **Assumed:** a publisher changes the revision whenever the contract changes, and labels each reply with its
  true revision. If either is false, no check here or in `session` can detect it.

## Recommendation

- **Adopt before the cache change:** `tests/reuse.test.ts` in `just check`, unchanged by that change. Also run at
  least 10,000 worlds with a new seed before merging it. See [verification](../../verification.md).
- **Decide before the cache change:** what a tie between known measures should do. We recommend refusing it as
  `ambiguous_match`. That matches the project direction, and it would make reuse exact, with no exception. The
  property passes either way. After such a fix it can be tightened to require the fresh proposal's own binding.
- **Defer the exhaustive search.** It gives the only guarantee within bounds that needs no second copy of the
  code, but six minutes is too slow for every check. Revisit it if a bug gets past the random search.
- **Defer model checking**, preferring Quint. Revisit it if `session` becomes asynchronous or shares state between
  concurrent reads.
- **Defer LemmaScript.** Revisit it if it leaves tech preview and `validate` returns refusals instead of throwing.
- **Reject** Alloy, Dafny, and Lean or Z3 written by hand. Each needs a second version of the matching rules that
  nothing keeps in step with `src`, and none would check the cache.

## Limits

- A passing search does not show that a failure is absent. "History is updated before the reply decodes" took up
  to 178 worlds to find, so a rarer mistake could pass 300.
- Each contract has one operation. Ties between operations or inputs, conflicting scope vocabularies, several
  matching operations and catalogs are not generated.
- The property checks safety, not progress. A session that rediscovered too often, or never cached, would pass.
  `tests/session.test.ts` covers the counts.
- The seeded mistakes were written by the author of the property. They show it can fail, not that it catches every
  mistake.

## Feeds

No design or decision cited this record at the time of writing.
