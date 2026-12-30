---
created: 2026-12-30
question: "Can any short sequence of calls make a session read a late reply that it should withhold?"
feeds: ../../decisions/2026-12-30-read-a-reply-after-the-contract-changed.md
---

# Model check of a reply that arrives after the contract changed

## Question

A session may now [read a reply that names a newer contract](../../decisions/2026-12-30-read-a-reply-after-the-contract-changed.md)
than its request was built from. Can any short sequence of calls make it read one that it should withhold?

The [developer guide](../../verification.md) asks for this check when a change touches what `session` keeps after a refusal.

## Answer

**No sequence of up to four steps did, within the small world below.** The check caught all ten seeded faults, including one for each
condition of the decision. The property test covers the same rules in a larger world, so this adds an exhaustive search and not a new
kind of evidence.

## Method

On December 30, 2026, we ran tla-ts 0.0.24 with Node 24.20 on `src` as this change leaves it. [`session.tla.ts`](references/session.tla.ts)
follows the harness of the [first trial](../2026-12-23-tla-ts-trial/README.md). It has one provider, two stations and four contracts:

- `base`, which the others are compared with
- `twin`, where a second measure has the same label, so that only a learned ID can select one
- `moved`, where the measure is in another field and a different measure is in the old one
- `rerouted`, where only the path differs

A step publishes a contract or reads a station. While a request is on its way, the download can fail, the contract can be replaced again,
or permission can be withdrawn. A reply can also lack a body or fail to decode. The session starts with `base` and no learned ID.

The harness judges each read only by what the host saw. [`run.mjs`](references/run.mjs) also replays all 65,536 sequences in plain Node,
which shares only the harness with tla-ts.

```sh
node dev_docs/research/2026-12-30-late-reply-model-check/references/run.mjs
```

## Results

"Violated" is the expected result for every row but the first. Both controls show that the harness reaches the reads in question.

| Case                                                    | tla-ts   | Distinct states | Plain replay |
| ------------------------------------------------------- | -------- | --------------- | ------------ |
| No change                                               | passed   | 439             | passed       |
| Control: two late replies are read                      | violated | 179             | violated     |
| Control: a late reply is read from a new field          | violated | 10              | violated     |
| A late reply is read with a contract of another version | violated | 11              | violated     |
| A late reply is read although the request changed       | violated | 19              | violated     |
| A late reply is read from the old places                | violated | 10              | violated     |
| A late reply with no body is read                       | violated | 14              | violated     |
| A late reply is never read                              | violated | 10              | violated     |
| A late reply that is withheld teaches                   | violated | 290             | violated     |
| A late reply teaches nothing                            | violated | 96              | violated     |
| Another version downloads the contract again            | violated | 11              | violated     |
| A withheld late reply is asked for again                | violated | 11              | violated     |
| Permission is not checked again after the download      | violated | 13              | violated     |

The whole run took seven minutes on a busy 12-core machine. In that run, the fault "asked for again" had no limit, so it called itself
until tla-ts ran out of memory. The table shows a second run of that case alone, with one extra request allowed.

## Limits

- It covers four steps, one provider and one numeric output. Text, series and custom proposers are left to
  `tests/drifted-reply.test.ts` and `tests/reuse.test.ts`.
- `read` is synchronous, so nothing here covers reads that overlap.
- The harness and the change have the same author.
