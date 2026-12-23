---
created: 2026-12-23
question: "When would model checking with tla-ts earn a place beside the property test, and is it ready?"
feeds: ../../decisions/2026-12-23-adopt-tla-ts-by-rubric.md
---

# When to use tla-ts on this library

## Question

When would model checking with [tla-ts](https://github.com/aidenybai/tla-ts) earn a place beside the
property test, and is it ready?

The [earlier comparison](../2026-12-22-read-path-verification/README.md) did not include this tool. It
deferred or rejected other model checkers partly because each checks a hand-kept second model.
tla-ts translates the TypeScript itself.

## Answer

**It suits rules about the order of calls, and it is not ready to block a merge.** It works on the real
`session` through a small harness and caught all nine seeded faults. The property test already catches the same
kinds of fault, so the trial shows no added detection. The gain is an exhaustive search within stated bounds.

Three things keep it from being a required check: it can report success after checking nothing, it
crashes on this code with four workers, and its own documentation says it translates some code wrongly.

## Method

On December 23, 2026, at commit `9635dcd`, we read the tla-ts documentation and issue titles, and four
accounts of formal methods in industry. We then ran version 0.0.24 on a copy of `src`, on a 12-core Linux
machine with Node 24.20.

[`references/session.tla.ts`](references/session.tla.ts) is the harness: one provider, three contracts,
two stations, and reads that succeed, fail to decode, lack permission, lose it midway, or meet an outage.
Its expectations use only what the host saw. [`references/run.mjs`](references/run.mjs) runs it on
the current code, two controls and nine seeded faults. It also replays every sequence in plain Node, which shares
nothing with tla-ts but the harness.

```sh
node dev_docs/research/2026-12-23-tla-ts-trial/references/run.mjs
```

## What the trial showed

Every sequence of four steps, with one worker. "Violated" is the expected result for everything but the
first row.

| Case                                               | tla-ts   | Distinct states | Seconds | Plain replay |
| -------------------------------------------------- | -------- | --------------- | ------- | ------------ |
| No change                                          | passed   | 676             | 35.2    | passed       |
| Control: two reads succeed                         | violated | 23              | 6.1     | violated     |
| Control: a read of `twin` succeeds                 | violated | 387             | 20.1    | violated     |
| A hit resends the first request                    | violated | 26              | 6.4     | violated     |
| Any reply that names a revision is accepted        | violated | 99              | 8.7     | violated     |
| History is updated before the revision is compared | violated | 476             | 25.6    | violated     |
| History is updated before the reply decodes        | violated | 583             | 28.0    | violated     |
| A failed refresh leaves the old publication usable | violated | 155             | 10.6    | violated     |
| Permission is checked only when the read starts    | violated | 6               | 5.5     | violated     |
| History is never updated                           | violated | 386             | 19.7    | violated     |
| A request is sent twice                            | violated | 4               | 5.3     | violated     |
| The first reply is decoded for every read          | violated | 26              | 6.1     | violated     |

- **A direct run checks nothing.** `tla src/session.ts` prints "No error has been found" after 0 states
  and exits 0, because the module only exports factories. This is
  [tla-ts issue #2724](https://github.com/aidenybai/tla-ts/issues/2724). `tla src/engine.ts` refuses,
  because the input type of `validate` has too many values to list.
- **Four workers crash it.** The same run with `WORKERS=4` failed on six of the twelve cases, the unchanged code
  among them, with `TlaError: A state refers to an object of another kind than it holds there.`
- **It merges equivalent states.** An earlier, smaller harness with nine actions reached seven steps in
  107 s and 2,742 states. Replaying every sequence would take about 4.8 million runs. That harness was not kept.
- **A weak expectation passes quietly.** The first draft missed the drift fault, because it compared values
  and never compared revisions. Only the seeded fault revealed that.
- **A control can mislead too.** Review found that the first control for `twin` failed even when no read of
  `twin` succeeded, and that three of the harness's rules had no seeded fault. Both are fixed here.
- **A skipped action does not fail the run.** Given a parameter it cannot list, tla-ts prints
  `tla-ts calls no …` and still exits 0. The runner now treats that line as a failure.

## What others report

- **Amazon S3 split the work by concurrency.** Its storage team used property testing to compare
  sequential runs with a reference model, and model checking for concurrent ones. Writing the models in the
  implementation's language made them easier to maintain
  ([summary of the SOSP 2021 paper](http://muratbuffalo.blogspot.com/2021/10/using-lightweight-formal-methods-to.html)).
  By that split, the property test is the right main check for `session`, which is synchronous.
- **Depot names the same triggers.** It recommends TLA+ for competing processes, tricky transaction
  boundaries and work across systems with no shared transaction, and not for a plain CRUD endpoint. It
  treats a violation as [a lead, not a verdict](https://depot.dev/blog/tla-verification).
- **A practitioner of 15 years** calls TLA+
  [a design accelerator](http://muratbuffalo.blogspot.com/2026/03/tla-as-design-accelerator-lessons-from.html),
  most useful before the code exists.
- **A literature review** of industrial use lists the learning curve and choosing the level of
  abstraction as obstacles, and notes that keeping a model in step with the code
  [is costly](https://arxiv.org/html/2411.13722v1). tla-ts removes much of that last cost. The harness and its
  expectations still need upkeep.

These accounts concern TLA+ and similar tools. We found no independent account of using tla-ts.

## How mature tla-ts is

- Its [introduction](https://tla-ts.com/docs.md) calls it "an early research preview" and says "Some code is
  translated wrong or not at all."
- The repository was created on October 26, 2026. It released fifteen versions of the `tla` package in the 19 days
  to December 20.
- Of 247 issues, 61 were open. By their titles, 14 report a check that passes when it should not, and
  7 of those are open.
- The [CLI has no flag](https://tla-ts.com/docs/types-and-bounds.md) to change the values tried for a type.
  They are set by writing the type as a union of literals.
- An exported `async` function
  [runs as one step](https://tla-ts.com/docs/separate-models.md#async-functions). A race across an `await` is
  found only if the harness splits the function by hand.

## What is proved, searched and assumed

- **Proved:** nothing.
- **Searched exhaustively, within bounds:** every sequence of four steps of the harness's thirteen actions,
  by tla-ts and by plain replay.
- **Not covered:** two providers, so isolation is untested. Also custom proposers, several outputs,
  conflicting scopes or units, and the refusal code a read gives.
- **Assumed:** that tla-ts translated the rest of `src` correctly. The replay agrees on all twelve cases,
  which is evidence for this harness only.

## Limits

- The author of the harness chose the faults, so they show that it can fail, not that it catches every mistake.
- Times are from the first of two runs. The second gave the same results and state counts, and took
  33.5 s for the unchanged case. Two runs of an earlier version of the harness took 57.0 s and 52.0 s for
  that case on the same machine, so times vary a lot between runs.
- The issue counts come from titles. We did not reproduce the reports, apart from issue #2724.
