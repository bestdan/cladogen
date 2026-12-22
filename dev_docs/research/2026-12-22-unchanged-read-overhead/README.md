---
created: 2026-12-22
question: "How much work does a session add to an ordinary read when the API has not changed?"
feeds: ../../decisions/2026-12-22-share-bindings-across-input-values.md
---

# What a session costs while the API stays the same

## Question

How much work does `session.read` add to an ordinary API call when the contract has not changed,
and which part of that work bears on a design decision?

## Method

On December 22, 2026 we ran the same offline reads through `session.read` and through a
[hand-written client](../experiments/overhead/hand-written.ts). The hand-written client builds the
same GET, sends the expected revision, checks the revision in the reply and validates the scalar.
It hard-codes the route, parameter names and response path.

| What was pinned | Value                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| Runtime         | `src` at `df54bf8eacc9957221e486d6f0f7ca78f953163d`, tree `426da33be14ff8d92f672426ffc70f32338141aa`          |
| Harness         | commit `875e6d81564ff58aedb1119769534676f2ec6211`, `overhead` tree `620d92938e43fef054ba975f430c34c561fb15d9` |
| Engine          | Node v24.20.0, V8 13.6.233.17-node.53                                                                         |
| Machine         | Intel Core i7-8700 at 3.20 GHz, 12 logical CPUs, Linux 7.0.0-44-generic x64, shared with other work           |
| Publication     | 987 bytes with one output, 1,559 bytes with four. Each has one operation and three parameters.                |
| Requirement     | 477 bytes with one output, 771 bytes with four                                                                |
| Response        | 125 bytes, a new object with new numbers for every execution                                                  |

Sizes are UTF-8 bytes of the serialized JSON. Nothing crossed a network.

To reproduce from a clone that has the pinned commit, after `pnpm install --frozen-lockfile`:

```sh
node dev_docs/research/experiments/overhead/measure.mjs /tmp/overhead
```

It writes `/tmp/overhead.json` and `/tmp/overhead.csv` in two to three minutes. The script extracts
the pinned `src` with `git archive`, compiles it with the harness in a temporary directory and starts
one process per scenario. Within a process, a batch of each client runs back to back and the order
alternates. We discarded 30 warmup batches and kept 100 pairs. A batch is 500 steps, or 50 in the
scenario that retains 100 entries. Every result is added to a total so the compiler cannot drop the
work. Opening a client and priming it are untimed except in the cold scenarios.

We ran the measurement three times: twice in the working checkout and once from a fresh clone. The
[summaries and every batch](references/) are kept beside this record. The one-minute load average
was between 2.5 and 12.5 at the start of a run.

### Scenarios

| Scenario             | One step                                                                          |
| -------------------- | --------------------------------------------------------------------------------- |
| `cold`               | Open a client and make its first read                                             |
| `warm`               | Repeat an identical read                                                          |
| `station`            | Read a station the client has not read before                                     |
| `interval`           | Read an hour the client has not read before                                       |
| `…-multiple`         | The same with four outputs: two measures in two scopes                            |
| `drift-reissued`     | Change only the revision, make the refused read, then read again                  |
| `drift-moved`        | Also move the route, parameters and field, make the refused read, then read again |
| `drift-retained-100` | `drift-reissued` with 100 stations already read                                   |

The hand-written client has a replacement ready for each revision. That charges it nothing for the
developer's work or the app release.

### Where each count comes from

- **Discoveries, dispatches and requests** are counted by a wrapper around the provider. Executions
  come from the offline source, which skips them when the revision is stale.
- **Lookups, hits, proposals, revalidations, evictions and discovery bytes** are differences in
  `session().counts`.
- **Validations, catalog use and JSON work** come from replacing the `validate` export and the global
  `JSON` methods during an untimed counting pass. JSON characters include every string passed to
  `parse` or returned by `stringify`.
- **Retained entries** are not exposed. After the counting pass we force a refresh. In the pinned
  source a refresh revalidates each held entry once, so the change in `revalidations` is the number
  held.

## Findings

Unless marked as inferred, each finding was observed in all three runs.

### A stable read sends one GET and does everything else locally

Both clients sent the same requests and returned the same fresh values in every scenario. Counts per
successful read were identical across the runs:

| Scenario             | Dispatches | Executions | Discoveries | Discovery bytes | Proposals | Validations | JSON calls | JSON characters | Entries held after 100 steps |
| -------------------- | ---------- | ---------- | ----------- | --------------- | --------- | ----------- | ---------- | --------------- | ---------------------------- |
| `cold`               | 1          | 1          | 1           | 987             | 1         | 2           | 67         | 10,280          | 1 per client                 |
| `cold-multiple`      | 1          | 1          | 1           | 1,559           | 4         | 5           | 229        | 32,453          | 4 per client                 |
| `warm`               | 1          | 1          | 0           | 0               | 0         | 1           | 25         | 3,252           | 1                            |
| `warm-multiple`      | 1          | 1          | 0           | 0               | 0         | 1           | 46         | 6,504           | 4                            |
| `station`            | 1          | 1          | 0           | 0               | 1         | 2           | 64         | 7,335           | 101                          |
| `interval`           | 1          | 1          | 0           | 0               | 1         | 2           | 64         | 7,319           | 101                          |
| `station-multiple`   | 1          | 1          | 0           | 0               | 4         | 5           | 226        | 27,810          | 404                          |
| `drift-reissued`     | 2          | 1          | 1           | 992             | 0         | 3           | 72         | 9,869           | 1                            |
| `drift-moved`        | 2          | 1          | 1           | 985             | 1         | 4           | 93         | 13,546          | 1                            |
| `drift-retained-100` | 2          | 1          | 1           | 992             | 0         | 102         | 1,953      | 48,479          | 100                          |

The hand-written client had the same dispatches and executions and zero in every other column. No
read used a catalog. Drift rows average two alternating revisions.

Discovery bytes are the size of the session's own copy of the publication, serialized again. They
are not response traffic, which would add headers and might be compressed. JSON characters are work
in memory and never leave the process.

### Added time per read

The first column is the hand-written median from each run. The others are the median paired
difference, session minus hand-written, with the 25th to 75th percentile over 100 pairs. The last
column spans the 5th to 95th percentiles of all three runs. All values are microseconds per step.

| Scenario             | Hand-written       | Run 1                     | Run 2                     | Run 3                     | 5th–95th        |
| -------------------- | ------------------ | ------------------------- | ------------------------- | ------------------------- | --------------- |
| `cold`               | 0.24 / 0.24 / 0.24 | 104.4 (102.8–107.4)       | 101.3 (100.5–103.0)       | 100.3 (97.4–103.9)        | 95.2–118.7      |
| `cold-multiple`      | 0.48 / 0.48 / 0.49 | 365.5 (362.2–373.3)       | 365.4 (353.8–405.2)       | 362.7 (359.2–366.8)       | 347.9–533.5     |
| `warm`               | 0.22 / 0.22 / 0.23 | 35.8 (34.7–37.1)          | 36.0 (35.3–37.0)          | 35.7 (35.2–37.0)          | 33.9–51.0       |
| `warm-multiple`      | 0.47 / 0.46 / 0.46 | 78.5 (77.9–79.4)          | 89.9 (83.8–99.3)          | 76.5 (75.8–78.5)          | 74.9–133.7      |
| `station`            | 0.23 / 0.23 / 0.22 | 93.9 (92.0–95.3)          | 92.5 (91.0–95.5)          | 92.5 (90.9–97.2)          | 87.8–126.2      |
| `interval`           | 0.23 / 0.24 / 0.25 | 91.4 (89.4–92.7)          | 97.6 (94.1–110.0)         | 92.8 (90.9–95.1)          | 86.1–142.2      |
| `station-multiple`   | 0.60 / 0.59 / 0.58 | 369.1 (366.3–372.2)       | 398.3 (384.4–417.2)       | 374.0 (369.3–379.1)       | 364.0–478.0     |
| `drift-reissued`     | 5.93 / 5.98 / 5.92 | 121.5 (120.7–123.1)       | 124.0 (122.5–130.3)       | 123.2 (121.1–128.2)       | 119.1–157.3     |
| `drift-moved`        | 5.89 / 5.99 / 5.86 | 173.1 (171.7–174.9)       | 169.9 (168.7–172.8)       | 167.8 (166.0–170.8)       | 163.9–191.1     |
| `drift-retained-100` | 6.08 / 5.92 / 5.99 | 2,043.6 (2,026.9–2,072.5) | 2,032.0 (2,009.3–2,058.0) | 2,015.4 (1,983.4–2,073.3) | 1,950.5–2,250.3 |

A control that timed the hand-written client against itself had a median difference within 0.001 µs
of zero in each run. Its 5th to 95th percentiles spanned −0.30 to 0.28 µs.

The ordering of scenarios held in every run, except that `station` and `interval` swapped places.
They take the same path. Run 2 was slower and more variable for the four-output scenarios: its
`warm-multiple` median was 14% above run 1.

The timed offline source answers immediately, so ratios between the two clients say little about a
real call. A warm session read takes over 150 times as long as the hand-written one and still adds
about 0.04 ms.

### More than half of a warm hit is validation

These parts were timed alone in one process beside a whole warm read. `validate` and `propose` are
the exported functions. The JSON rows repeat the calls that `session.read` makes, because the
originals cannot be timed separately from outside.

| Part                                                       | Median in each run, µs | On a hit | On a miss                  |
| ---------------------------------------------------------- | ---------------------- | -------- | -------------------------- |
| Whole warm read                                            | 34.3 / 35.1 / 34.4     |          |                            |
| Validate one output                                        | 19.0 / 19.8 / 19.2     | Once     | Once, plus once per output |
| Copy the caller, build its two keys, check it is unchanged | 9.4 / 9.5 / 9.6        | Once     | Once                       |
| Copy the publication                                       | 10.0 / 10.0 / 10.0     | Never    | Once per output            |
| Propose one output                                         | 12.3 / 12.5 / 12.6     | Never    | Once per output            |

Validation is 55–56% of a warm read and caller JSON is 27–28%. The remaining 6 µs is unattributed.
Parts timed alone can be compiled differently from the same code inside a read, so treat the
split as approximate.

### A changed input costs a full miss and leaves an entry behind

A new station or hour always missed. It cost 56–62 µs more than a warm read with one output and
291–308 µs more with four. These are differences between scenario medians, not paired
measurements. The first read of each new input pays this. Reading it again is a hit.

Every distinct combination of inputs stayed in memory, once per output. After reading
9,999 more stations the session held 10,001 entries and the heap had grown by 37.5 MB after a forced garbage
collection, about 3.7 KB per entry. The same loop with the hand-written client grew it by 0.04 MB.

### Revision drift revalidates everything retained

With one entry, recovering from a reissued contract added 121–124 µs. With 100 entries it added
2.0 ms. Each extra entry cost about 19 µs, the same as one validation. The refresh happens inside
the read that found the drift, for entries that read did not ask for.

Inferred: if the cost stays linear, 10,000 retained entries would block that read for about 190 ms on
this machine. We did not measure beyond 100.

### The first read in a new process costs milliseconds

We also timed one cold read in each of 40 new processes per client, before any warmup. Module loading
is excluded. The hand-written median was 0.21, 0.21 and 0.35 ms in the three runs, and the session
median was 2.4, 2.4 and 4.2 ms. Run 3 was unstable: its middle half of paired differences spanned
2.3–4.8 ms. The session's first read was slower in all three runs. The size of the difference is
known only to within a factor of about two.

### What each side has to supply

| Party                        | Hand-written client                                                          | Session                                                                                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publisher, for a stable read | Documentation, and a revision that is checked before execution               | The same revision, a machine-readable publication, matching labels for the operation, inputs and outputs, a unit for each output, and a scope that is declared or can be inferred |
| Publisher, for `drift-moved` | A new revision                                                               | Also stable identities and versions. The output label changed too, so its identity was the only evidence that it was the same measure                                             |
| Caller                       | A function per contract, with the route, parameter names and path written in | One requirement naming providers, roles, labels, formats, scope and unit, plus a session to keep                                                                                  |
| Caller, after a revision     | A new function and a release                                                 | One more read after the refusal. Neither client retries by itself                                                                                                                 |

## Which design decisions this bears on

**Whether binding reuse should ignore input values.** This is the decision the evidence bears on
most. Input values cause all of the extra proposals, publication copies and validations in the
`station` and `interval` scenarios, and all of the growth in retained entries. The proposer reads
labels, types and formats rather than values, and every request in those scenarios
used the same route and parameter names. The
gap between a miss and a hit is an upper bound on the time saved per read. We did not build that
design or test whether it is safe. Inferred: memory and drift cost are stronger reasons than time per
read, because they grow with use while the miss cost is a fraction of a millisecond.

**Whether warm revalidation matters next to a network call.** We measured no network. As
arithmetic, 36 µs is 0.4% of an assumed 10 ms round trip, and a one-output miss is 0.9%. On this
machine and at this publication size, that gives little reason to weaken the check before dispatch.
The same validation repeated for every retained entry during drift is a separate cost, and it bears
on how many entries to keep and when to revalidate them.

## Limits

- One Linux machine running Node, with other work on it. No Hermes, phone or browser was
  measured, and these times should not be scaled to predict one.
- The fixtures are small and synthetic. Each miss copies and searches the whole publication, so
  a contract with many operations should cost more. That is inferred from the source and unmeasured.
- The timings are medians of batch averages. They describe throughput and hide the slowest single
  read in a batch. Garbage collection falls in whichever batch triggers it.
- The API is synchronous and the source is local. Concurrency, response parsing and network
  failure are outside the comparison.
- `drift-moved` alternates between two contracts the session has already learned. The first move
  to an unfamiliar contract was not timed separately.
- These fixtures are exposed. The [tests](../../../tests/overhead.test.ts) check the harness and the
  current source for regressions. They are not independent evidence about adaptation.

## Feeds

No design yet. It is evidence for a decision on the binding cache's key, size and refresh.
