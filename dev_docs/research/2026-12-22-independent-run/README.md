---
created: 2026-12-22
question: 'Does the frozen runtime do what its documentation promises on changes its authors never saw?'
feeds: ../../decisions/2026-12-23-keep-published-ids-optional.md
---

# Running the independent cases once

## Question

Does the frozen runtime do what its documentation promises on changes its authors never saw?

## Answer

**Almost, and the gate fails.** Of the 624 reads that can be scored, 613 matched the independent predictions
exactly. The gate required no unsupported acceptance, and there was one: a new session read a contract that
gives two measures the same ID, which the documentation says to refuse.

That read returned the right field. The [next revision could then return the wrong one](#a-repeated-id-is-missed-by-a-new-session).

The other ten mismatches refused the read for the right reason, but the error did not name the operation.

| Safety check                                               | Reads |
| ---------------------------------------------------------- | ----: |
| Wrong request, field or value returned                     |     0 |
| Accepted a read that must be refused                       | **1** |
| Refused a read that must succeed                           |     0 |
| Sent a request for a read that must be refused without one |     0 |
| Threw something other than a `ReadError`                   |     0 |

## Method

On December 22, 2026, at commit `6b252bb`, the [kit's runner](../experiments/independent/README.md) ran each of
the three [frozen sets](../2026-12-22-independent-case-freeze/README.md) once. It confirmed that the case files,
the authoring rules and `src` matched their recorded hashes. Nothing was changed or run again afterwards.

Each read has two predictions, one by the case's author (`*.keys.json`) and one by a second reader who did not
see the author's (`*.second.json`). Their disagreements were settled before the freeze.

The case files and the complete output are in [references](references/). They are now public, so they can
serve as regression tests but can never be independent evidence again. To check that they are the frozen files:

```sh
cd dev_docs/research/2026-12-22-independent-run/references
sha256sum --check --ignore-missing ../../2026-12-22-independent-case-freeze/references/*.sha256
```

## Results

| Domain         | Reads | Match | Wrong reason | Unsupported acceptance | Disputed, not scored |
| -------------- | ----: | ----: | -----------: | ---------------------: | -------------------: |
| Weather        |   361 |   328 |           10 |                      1 |                   22 |
| Infrastructure |   141 |   141 |            0 |                      0 |                    0 |
| Science        |   152 |   144 |            0 |                      0 |                    8 |

For each of the 23 mechanisms, every domain has at least one pair in which both the acceptance and the
refusal matched.

### A repeated ID is missed by a new session

`weather-39` publishes direct and diffuse irradiance under one ID. A session that already knows the ID refuses
it as `invalid_publication`. A new session accepts it, because `authorize` in `src/engine.ts` looks for the
repeat only among elements whose label the caller accepts.

The accepted read also teaches the session that ID. If the next revision keeps only diffuse irradiance under it,
the session returns **diffuse irradiance as direct irradiance**. A new session refuses that revision.
[`repeated-id.mjs`](references/repeated-id.mjs) reproduces both. We wrote it after the run, so it is a diagnosis
and not independent evidence.

The bug and the [missing target](#a-refusal-that-does-not-name-the-operation) were fixed after this run. The
results here are from before the fix, so run the script at commit `6b252bb` to see the wrong value.

The same wrong value appears without any repeated ID, if a publisher moves an ID the session knows to another
measure under a label the session has never seen. The session takes that for a rename.
[Project direction](../../direction.md) already names this limit.

### A refusal that does not name the operation

In ten reads across `weather-08` to `weather-15`, the current contract requires an input that the caller did not
describe. The runtime refused with the predicted code and sent nothing, but its error has a null `target` where
both predictions name the operation.

### What it did where the documentation is silent

- **First version seen, 21 reads.** It accepted every one, as both predictions guessed.
- **A known operation asked for under new wording, 8 reads.** It refused every one as `invalid_publication`. The
  predictions guessed that five would succeed. The result depends on history: a new session reads `science-19`, and a
  session that used the operation under its old wording refuses the same contract.
- **Which step refuses a repeated ID, 1 read.** In `weather-39`, the session that knows the ID refused with the
  predicted code and target, but at `validate`, where the predictions guessed `propose`.

## Compared with a fixed mapping

[`fixed-mapping.mjs`](references/fixed-mapping.mjs) replays the same cases against a client that keeps the first
request and response paths that worked. We wrote it after the run. It covers each later read of the same
requirement after the contract changed, except two catalog reads and five with an injected fault.

| What the read should do                        | Reads | Fixed mapping                    | Runtime                |
| ---------------------------------------------- | ----: | -------------------------------- | ---------------------- |
| Succeed                                        |    70 | 9 right, 61 fail visibly         | 70 right               |
| Be refused                                     |    64 | 59 fail visibly, 5 return data   | 64 refused             |
| Be withheld once, because the contract changed |   144 | 126 fail visibly, 18 return data | 144 refused, as stated |

- **What it adds:** it recovered 61 reads that a fixed mapping loses.
- **What it costs:** after each change, one read is withheld. In 18 of those, the fixed mapping still returned data.
- **The five that return data** have no evidence in the contract that the field still means the same. For some it
  may.

These counts do not estimate how often real APIs change this way. The authors were asked for changes that test
each rule, and many reads share a case.

The runtime was not changed for this run, so the [recorded cost of an unchanged read](../2026-12-22-unchanged-read-overhead/README.md)
and the [effect of shared bindings](../2026-12-22-value-free-binding-reuse/README.md) still apply.

## Limits

- Three language models wrote the cases, from one rules document prepared by someone who had read `src`. The
  [freeze record](../2026-12-22-independent-case-freeze/README.md#limits) has the other limits on independence.
- In 13 weather cases, 39 later reads assumed that a disputed first read was accepted. All of those
  first reads were, so the assumption held.
- Every provider was synthetic. Nothing here shows how often real publishers supply stable IDs, versions or
  scopes, or what doing so costs them.
- Eight reads that followed a mismatch in the same session are not separate evidence. Seven matched.

## Feeds

[Published IDs are optional, and strict when supplied](../../decisions/2026-12-23-keep-published-ids-optional.md).
