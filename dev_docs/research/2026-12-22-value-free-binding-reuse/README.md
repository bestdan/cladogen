---
created: 2026-12-22
question: "What changes in cost and safety when one cached binding serves every input value?"
feeds: ../../decisions/2026-12-22-share-bindings-across-input-values.md
---

# Sharing one binding across input values

## Question

What changes in cost and safety when one cached binding serves every input value?

## Answer

- **Reading a new station or hour now costs the same as repeating a read.** It makes no proposal and one
  validation instead of two, and adds about 37 µs instead of 94 µs. With four outputs it adds 83 µs
  instead of 375 µs.
- **Entries no longer grow with the data read.** After 10,000 stations a session holds 1 entry
  instead of 10,001, and its heap has grown by 0.24 MB instead of 37.5 MB.
- **Drift no longer costs more after many stations.** Recovering from a reissued contract after 100
  stations revalidates 1 entry instead of 100, and adds 0.13 ms instead of 2.1 ms.
- **A repeated read may be 1 to 2 µs slower, and the first read in a process about 0.06 ms slower.** No
  other regression was visible.
- **One binding could be wrongly refused, before and after the key changed.** The runtime measured
  here fixes it. See [the displaced binding](#a-learned-id-can-displace-a-cached-binding).

## Method

On December 22, 2026 we ran the [overhead harness](../experiments/overhead/) on two revisions. It and its
scenarios are described in the [earlier record](../2026-12-22-unchanged-read-overhead/README.md).

| What was pinned | Value                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| Before          | `ab35f5bb236a8de21c5898d16ae5ab36ade1fb26`, `src` tree `ae40de22fb4956b8c2d2611f200761c14920b430`     |
| After           | `ee292eb58e736e6c30444127566a8c45d35a5f9d`, `src` tree `e6fd4483bcad204c654e929fc64e3d87d98d26e9`     |
| Harness         | `overhead` tree `71f2de2645be6c0e097febd928697a15f953bb7f`, the same for both, no uncommitted changes |
| Engine          | Node v24.20.0, V8 13.6.233.17-node.53                                                                 |
| Machine         | Intel Core i7-8700 at 3.20 GHz, 12 logical CPUs, Linux 7.0.0-44-generic x64, shared with other work   |

The "after" commit was on a branch and may not survive a squash merge. Any commit with the same `src` tree
reproduces it:

```sh
node dev_docs/research/experiments/overhead/measure.mjs /tmp/after <commit>
```

Three pairs ran as before, after. Other work slowed parts of the second and third pairs, so we ran two
more pairs as after, before. No run was discarded. The one-minute load average at the start of a run was
between 1.6 and 55. The [summaries and every batch](references/) are beside this record, and
[`compare.mjs`](references/compare.mjs) prints the timing table from them.

We also ran the harness once at its default revision. Its counts were identical to the earlier record's.

## Findings

### Counts

These were identical in all five runs of each revision. Both clients sent the same requests in both.
Each cell is before → after, per successful read except in the last column.

| Scenario             | Proposals | Validations | Revalidations | JSON characters | Entries held after 100 steps |
| -------------------- | --------- | ----------- | ------------- | --------------- | ---------------------------- |
| `cold`               | 1 → 1     | 2 → 2       | 0 → 0         | 10,318 → 10,284 | 1 → 1 per client             |
| `cold-multiple`      | 4 → 4     | 5 → 5       | 0 → 0         | 32,629 → 32,493 | 4 → 4 per client             |
| `warm`               | 0 → 0     | 1 → 1       | 0 → 0         | 3,271 → 3,237   | 1 → 1                        |
| `warm-multiple`      | 0 → 0     | 1 → 1       | 0 → 0         | 6,592 → 6,456   | 4 → 4                        |
| `station`            | 1 → 0     | 2 → 1       | 0 → 0         | 7,373 → 3,247   | 101 → 1                      |
| `interval`           | 1 → 0     | 2 → 1       | 0 → 0         | 7,357 → 3,237   | 101 → 1                      |
| `station-multiple`   | 4 → 0     | 5 → 1       | 0 → 0         | 27,986 → 6,466  | 404 → 4                      |
| `drift-reissued`     | 0 → 0     | 3 → 3       | 1 → 1         | 9,926 → 9,858   | 1 → 1                        |
| `drift-moved`        | 1 → 1     | 4 → 4       | 1 → 1         | 13,605 → 13,537 | 1 → 1                        |
| `drift-retained-100` | 0 → 0     | 102 → 3     | 100 → 1       | 50,417 → 9,858  | 100 → 1                      |

`drift-retained-100` reads 100 stations first. Its name describes what the old key retained.

### Added time per read

Each value is one run's median paired difference, session minus hand-written, in microseconds. The
hand-written client's code never changes, so its time shows interference. A `*` marks a run where it took
more than 1.5 times its fastest run in that scenario. The medians leave those runs out.

| Scenario                | Before, each run                            | Median  | After, each run                             | Median  |
| ----------------------- | ------------------------------------------- | ------- | ------------------------------------------- | ------- |
| `cold`                  | 107.6 / 107.7 / 104.2 / 104.4 / 102.0       | 104.4   | 101.9 / 104.1 / 104.2 / 230.6* / 105.2      | 104.1   |
| `cold-multiple`         | 346.2 / 430.8 / 360.5 / 380.1 / 801.0*      | 370.3   | 353.8 / 370.0 / 373.9 / 364.5 / 360.8       | 364.5   |
| `warm`                  | 34.7 / 74.6* / 35.3 / 36.3 / 70.9*          | 35.3    | 35.7 / 40.9 / 36.9 / 36.6 / 37.7            | 36.9    |
| `warm-multiple`         | 80.8 / 175.2* / 80.8 / 92.4 / 97.5          | 86.6    | 81.9 / 100.0 / 82.5 / 82.4 / 82.5           | 82.5    |
| `station`               | 92.5 / 218.9* / 91.6 / 106.1 / 97.2         | 94.9    | 36.5 / 41.9 / 36.8 / 36.3 / 36.8            | 36.8    |
| `interval`              | 93.5 / 208.5* / 95.0 / 89.3 / 94.5          | 94.0    | 35.9 / 37.5 / 36.0 / 37.2 / 36.9            | 36.9    |
| `station-multiple`      | 372.7 / 396.7 / 374.9 / 369.4 / 406.2       | 374.9   | 80.6 / 83.0 / 81.7 / 83.0 / 84.0            | 83.0    |
| `drift-reissued`        | 120.6 / 125.8 / 123.4 / 119.7 / 123.0       | 123.0   | 123.7 / 124.5 / 120.9 / 123.2 / 123.6       | 123.6   |
| `drift-moved`           | 177.6 / 173.1 / 173.9 / 378.3* / 176.0      | 175.0   | 178.6 / 176.6 / 174.7 / 180.0 / 181.3       | 178.6   |
| `drift-retained-100`    | 2281.6 / 2125.6 / 2060.3 / 4529.3* / 2018.9 | 2,093.0 | 128.3 / 129.8 / 151.9 / 130.2 / 131.0       | 130.2   |
| First read in a process | 2395.2 / 2445.5 / 2431.4 / 2592.2 / 2450.5  | 2,445.5 | 2500.1 / 2509.2 / 4755.7* / 2542.0 / 2497.6 | 2,504.7 |

- **The runs agree on every improvement.** In `station`, `interval`, `station-multiple` and
  `drift-retained-100` the slowest "after" run is under half the fastest "before" run.
- **`warm` is close to the noise.** The unmarked runs overlap: 34.7–36.3 µs before and 35.7–40.9 µs after.
  The medians differ by 1.6 µs. Each read now also copies the requirement's inputs once to build the key.
  We did not isolate that cost.
- **The first read in a process is about 0.06 ms slower.** Four of the five "after" runs fall between
  2.50 and 2.54 ms. Four of the five "before" runs fall between 2.40 and 2.45 ms.
- **`cold`, `warm-multiple` and the other drift scenarios show no difference** larger than the spread
  between runs.

The middle half of the 100 pairs in each run is in the summaries. In the unmarked `station` runs it was at
most 17 µs wide before and 11 µs after.

### Heap

After 9,999 further stations and a forced garbage collection, the heap had grown by 37.5 MB in every
"before" run and by 0.23–0.24 MB in every "after" run. The hand-written client grew by 0.04 MB. The
session held 10,001 entries before and 1 after.

### A learned ID can displace a cached binding

An earlier record [inferred](../2026-12-22-read-path-verification/README.md#what-is-proved-searched-and-assumed)
that a cached binding and a fresh proposal cannot differ in whether a read is accepted. That is false at
`ab35f5b`. One contract publishes three fields, at one revision:

| Field            | Label                  | Scope    | ID       |
| ---------------- | ---------------------- | -------- | -------- |
| `observed.rain`  | `Precipitation amount` | Observed | none     |
| `observed.gauge` | `Gauge catch`          | Observed | `shared` |
| `outlook.rain`   | `Precipitation amount` | Forecast | `shared` |

| Step | Read of `Precipitation amount` | Before                      | Key changed, nothing else   | After     |
| ---- | ------------------------------ | --------------------------- | --------------------------- | --------- |
| 1    | `S17`, Observed                | `rain`                      | `rain`                      | `rain`    |
| 2    | `S17`, Forecast                | `outlook`                   | `outlook`                   | `outlook` |
| 3    | `S17`, Observed                | refused: `invalid_proposal` | refused: `invalid_proposal` | `gauge`   |
| 3    | or `S18`, Observed             | `gauge`                     | refused: `invalid_proposal` | `gauge`   |

Step 2 teaches that the ID `shared` means the requested measure. A known ID outranks a label, so `gauge`
becomes the only eligible field and the cached `rain` does not. Before the change, only a repeat of the
same station met this. Sharing the binding would have spread it to every station. The session now makes a
new proposal before it refuses a reused binding as ineligible.

The property does not generate this contract. Example tests in `tests/session.test.ts` cover it.

### Seeded mistakes

The earlier record's `seeded-faults.mjs` no longer runs to the end. Its first control passes, then it stops
at `expected exactly one: const key = JSON.stringify(single);`, because that line is gone.
[`seeded-faults.mjs`](references/seeded-faults.mjs) beside this record applies equivalent mistakes, and
new ones, to the current code. The property columns give the first world that fails with seed 1.

| Mistake                                                         | Default proposer  | Wrapped proposer  | Example tests that fail |
| --------------------------------------------------------------- | ----------------- | ----------------- | ----------------------- |
| None                                                            | passes            | passes            | 0                       |
| A hit resends the first request                                 | 3                 | passes            | 6                       |
| A hit is checked against the evidence it was proposed from      | 1 (pinned)        | 1 (pinned)        | 2                       |
| A hit fills in the live values without checking them            | 11                | passes            | 1                       |
| A hit is trusted for any requirement with the same output label | 1 (pinned)        | 1 (pinned)        | 33                      |
| The key is the output label alone                               | passes            | passes            | 7                       |
| The key omits values for a custom proposer too                  | passes            | passes            | 1                       |
| The key keeps values for the built-in proposer                  | state not reached | passes            | 7                       |
| An entry displaced by a learned ID is refused                   | passes            | passes            | 2                       |
| The placeholder value is unsafe in a path                       | passes            | passes            | 3                       |
| A refresh restamps entries without revalidating them            | passes            | passes            | 8                       |
| A refused read is remembered without its values                 | passes            | state not reached | 2                       |
| Refused reads are remembered without limit                      | passes            | passes            | 1                       |
| Permission is checked only when the read starts                 | 25                | 8                 | 3                       |
| A failed refresh leaves the old publication usable              | 11                | 11                | 2                       |
| Any reply that names a revision is accepted                     | 2                 | 2                 | 45                      |
| History is updated before the reply decodes                     | 113               | 113               | 0                       |
| A binding is cached before the reply decodes                    | passes            | passes            | 1                       |
| Every provider shares one history                               | 3                 | 3                 | 1                       |

- **A wrapped proposer misses the two mistakes that sharing makes likely:** resending the first request and
  not checking live values. The property therefore runs each world with both kinds of proposer.
- **Two mistakes that the property used to catch now pass it:** a key of the output label alone, and a refresh
  that does not revalidate. Validation refuses the wrong binding and the session proposes again, so a
  read's result is still right with the built-in proposer. They now cost only extra proposals, which the
  example tests count.

### Wider search

With seed 1797951724, 10,000 worlds passed with each proposer on the "after" source, in 2 minutes 18 seconds
together. The default proposer reused a binding 34,026 times. In 11,748 of those the session had never read
that station from that provider. The wrapped proposer reused one 19,442 times. With the committed seed and
300 worlds the default proposer reached the new-station state 359 times.

## Limits

- One shared Linux machine running Node. No phone, browser or Hermes was measured, and these times should
  not be scaled to predict one.
- The fixtures are small and synthetic, and these tests are exposed regression tests rather than an
  independent evaluation.
- A session with a custom proposer keeps the old policy: one entry per set of values. It was not timed.
- No scenario now retains many entries, so the cost of revalidating them was not measured after the change.
  It should still be about one validation each for a host with many distinct requirements.
- The seeded mistakes were written by the author of the change.

## Feeds

[One cached binding serves every input value](../../decisions/2026-12-22-share-bindings-across-input-values.md).
