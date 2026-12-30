# Overlapping reads

Compares three ways to check the rule for overlapping reads in the
[design of an asynchronous read](../../../designs/2026-12-30-read-asynchronously.md): a random search, tla-ts and Quint. The runner plants the same
mistakes for each one and reports which it caught.

```sh
node dev_docs/research/experiments/overlapping-reads/run.mjs [search] [tla] [quint] [http]
```

All of it takes a few minutes with four jobs (`JOBS`), and `search` alone about half a minute. It needs network, and Java 21 for
Quint. It installs the tools in a temporary directory, adds [`prototype.patch`](prototype.patch) to a copy of `src` from `0d267a7`, and changes nothing
in the repository. **The prototype exists only to try the design.** It repeats code that the build must share with `read`.

| File                               | Holds                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| [`world.ts`](world.ts)             | One provider with four contracts. It judges each read by what the host saw            |
| [`search.ts`](search.ts)           | Random orders of reads, contract changes, deliveries and cancels, on the prototype    |
| [`http.ts`](http.ts)               | The design's provider with `fetch`, against an HTTP server on this machine            |
| [`overlap.tla.ts`](overlap.tla.ts) | The same world for tla-ts, which tries every order of a few actions, on the prototype |
| [`overlap.qnt`](overlap.qnt)       | The rule again, written by hand in Quint. It has no code from the library             |

## Result

On December 30, 2026, with tla-ts 0.0.37 and Quint 0.35.1, on a busy 12-core Linux machine with Node 24.

| Planted mistake                                         | Random search | tla-ts | Quint            |
| ------------------------------------------------------- | ------------- | ------ | ---------------- |
| A late reply is read with the contract it was asked for | caught        | caught | caught           |
| IDs learned during the wait are ignored                 | caught        | caught | caught           |
| A changed request is not noticed                        | caught        | caught | caught           |
| Reads keep using a contract known to be old             | caught        | caught | caught           |
| A failed download leaves the old contract usable        | caught        | caught | caught           |
| Each read downloads for itself                          | caught        | caught | not in the model |
| A failed download is never forgotten                    | caught        | caught | not in the model |
| A download that fails at once is never forgotten        | caught        | caught | not in the model |
| The session learns before it decodes                    | caught        | caught | not in the model |
| Permission withdrawn during the wait is not noticed     | caught        | caught | not in the model |
| A cancelled read still teaches                          | caught        | caught | not in the model |
| One cancelled read drops the download for the others    | caught        | caught | not in the model |
| A dropped download still counts when it arrives         | caught        | caught | not in the model |

With no mistake, all three passed. tla-ts also passed a world with a cancel and no lesson (955 states). Each
search reached reads that both gave a value and reads that followed a changed contract.

|                        | Random search                                     | tla-ts                                               | Quint, with its TLC backend                       |
| ---------------------- | ------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------- |
| Runs                   | The prototype's code                              | The prototype's code, translated                     | A model                                           |
| Covers                 | 3,000 random worlds of 14 steps for each case     | Every order of two reads, one change and one lesson  | Every order of two reads and two contract changes |
| States with no mistake | Not counted                                       | 1,112                                                | 12,358                                            |
| Time with no mistake   | About 10 s                                        | 60 s to 115 s                                        | 45 s to 65 s                                      |
| Can miss               | A rare order. One mistake broke 4 worlds in 3,000 | What needs more reads, or that it translates wrongly | Any difference between the code and the model     |

**It also works over HTTP.** `http.ts` runs the provider that the design shows, with `fetch`, against a server on the same machine. All
seven checks passed: three reads shared one download, three followed a moved field, a changed route refused a read and the next one
worked, a cancelled read left the download to its neighbour, and a request that ran out of time failed without harm to the next.

**Use a random search as the required check, and tla-ts by hand.** Both run the code, so they can catch a slip in it. Quint can only show
that the rule is sound. That is worth most before there is code, and here a prototype was as quick to write.

## What went wrong on the way

- **None of the three found a bug that the prototype had.** If `discover` threw an error before it returned a promise, the failed download
  was remembered for good. A reviewer found it. No provider in the world failed without waiting, so no search could reach it. Now one does.
- **The first model in Quint missed a mistake.** Its rule tested the same variable that the mistake changed. It now keeps a second one.
- **The first world hid a mistake too.** Its host refused a cancelled request itself, as `fetch` does, so a late reply never came.
- **tla-ts can also check a folder as a service,** and then runs `async` functions with no harness. That mode also fails if no
  one-at-a-time order ends in the same state. Overlapping reads don't, probably because the session counts its own work. So this harness
  makes each delivery an action instead.

## Limits

- **It searches, and proves nothing.** The author of the rule also wrote the world and most of the mistakes.
- **The world is small:** one provider, one output and the built-in proposer. A read with several outputs, a custom proposer, `read` used
  beside `readAsync`, more than 1,000 refusals, a `dispatch` that fails, and permission withdrawn during `discover` are not covered.
- **tla-ts had a different small world for some mistakes,** with a failure or a cancel, or with a third read. `run.mjs` lists them.
- **Quint's eight gaps are a choice.** The model could hold them, at the cost of writing each one.
- **Times vary.** Other work was running on the machine.
