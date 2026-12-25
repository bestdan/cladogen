# Independent cases

This directory holds the kit for one evaluation: does the frozen runtime do what its documentation
promises, on changes written by authors who have never seen its source or tests? The cases were
[frozen](../../2026-12-22-independent-case-freeze/README.md) and then
[run once](../../2026-12-22-independent-run/README.md). They are public now, so another evaluation needs new ones.

An earlier pilot could not answer that, because its predictions of refusals were
[incomplete](../../2026-12-22-transfer-audit.md#what-the-failed-pilot-could-distinguish). Here a program
checks completeness before anything runs.

| File                                                     | What it is                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [authoring-packet.md](authoring-packet.md)               | Everything an author gets: rules, formats, a worked example, coverage, open points      |
| [check.ts](check.ts)                                     | The case format, its checker, the comparison of two key files and the manifest          |
| [run.ts](run.ts)                                         | Runs a checked, unchanged set against the frozen runtime and compares it                |
| [the kit's tests](../../../../tests/independent.test.ts) | Exposed weather cases that prove the kit works. They are not evidence about the runtime |

## Protocol

1. **Write.** Three authors, each a different agent, get only the packet. One covers weather and the
   others each pick another domain. Each writes an inputs file and a keys file that cover every mechanism.
2. **Check.** Run the checker on both files. Send back its messages and nothing else.
3. **Key again.** A second agent gets the packet and the inputs, not the author's keys, and writes its
   own keys file.
4. **Settle.** Run the checker on all three files. Settle each disagreement from the packet alone, before
   any run. Record every gap in the packet that caused one. If the packet does not decide, both files
   mark the field disputed.
5. **Freeze.** The checker prints a manifest once both key files agree. It covers the three case files and
   the packet. Commit the manifest. Keep the case files private and outside the repository.
6. **Run once.** The runner refuses if the checker finds a problem, a case file or the packet differs from
   the manifest, or `src` is not tree `e6fd4483bcad204c654e929fc64e3d87d98d26e9`. Its output includes the
   hashes of the checker and the runner, which may be repaired after the freeze. Record its full output,
   whatever it says, in a dated research record, and publish the case files with it. From then on they are
   regression tests and can never be independent evidence again.

A runtime or packet that changes after step 5 needs new cases.

The first set and the tree in step 6 call the contract version `revision`. The kit now calls it `contractVersion`, so
a new evaluation must freeze a later tree and set `frozen` in [run.ts](run.ts) to it.

## Who may see what

| Party               | Before the run                                                          | Never before the run                         |
| ------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| Author              | The packet, their own files, the checker's messages                     | `src`, `tests`, this repository, other cases |
| Second agent        | The packet, one author's inputs, the checker's messages                 | That author's keys, `src`, `tests`           |
| Whoever runs a tool | Case IDs, mechanism names and problems, which is all the checker prints | The contents of a case                       |
| Whoever settles     | The two predictions in dispute, the inputs behind them and the packet   | `src`, `tests`, any runtime result           |

## Commands

Run them from the repository root. Inputs, keys and second keys must have different file names.

```sh
kit=dev_docs/research/experiments/independent

# Structure, completeness and coverage of one author's work
node --no-warnings $kit/check.ts weather.inputs.json weather.keys.json

# The same, plus agreement with the second keys. Prints the manifest only if there is no problem.
node --no-warnings $kit/check.ts weather.inputs.json weather.keys.json weather.second.json > weather.sha256

# The run
node --no-warnings $kit/run.ts weather.inputs.json weather.keys.json weather.second.json weather.sha256 > weather.result.json
```

The checker exits 1 if it finds a problem. The runner exits 0 if every scored read matched, 1 if any did not and
2 if it refused to run.

## Reading a result

Each read is compared by its request, then the response path of each output, then its value. A refusal is
compared by code, stage, target and dispatch. The library does not report which path it read, so
the checker requires every value in a reply to be different and the runner finds the path from the value.

| Verdict                  | Meaning                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `match`                  | Everything the key states was observed                                                                      |
| `wrong acceptance`       | Both accept, but the request, a path or a value differs                                                     |
| `unsupported acceptance` | The runtime accepted a read that the key says must be refused                                               |
| `unnecessary refusal`    | The runtime refused a read that the key says must succeed                                                   |
| `wrong reason`           | Both refuse, but the code, stage, target or an expected dispatch differs                                    |
| `dispatched refusal`     | The runtime sent a request for a read that the key says must be refused without one, whatever happened next |
| `unexpected exception`   | Something other than a `ReadError` was thrown                                                               |
| `disputed`               | The key disputes the outcome, or the read differs only in disputed fields. It is not scored                 |

`afterMismatch` marks a read that is not separate evidence, because the session's history may already differ
from the one the key assumes. It follows any earlier difference in the same session, disputed ones
included, except a refusal that differs only in its target or in whether `propose` or `validate` refused.

## Limits

- The authors are language models. They may have been trained on similar material, or on this public
  repository, and cannot reliably tell.
- Their isolation is an instruction, not an enforced boundary.
- The orchestrator has read `src`, and so has the author of this kit. The packet cites a document for
  each rule, but what it includes and leaves open was chosen by someone who knew the implementation.
- The checker proves that keys are complete and consistent with the format. It cannot tell whether a
  prediction is right, or whether a case exercises the mechanism it names.
- A catalog read runs outside the session with no history, because a session never consults a catalog.
  An installed mapping reaches the session through a custom proposer. Neither tests how a host would
  combine them.
- Agreement between two models from one packet is weaker evidence than two independent specifications.
