---
created: 2026-12-27
status: accepted
convention: ../read-failures.md
---

# Compare a proposed series with the only place it can be

## Context

A proposer says where each output is, and validation checks it. For a single value, the default proposer takes the first match, and
validation refuses a tie. That doesn't work for a series, because
[the key is looked for only beside the other columns](2026-12-26-look-for-the-key-beside-the-other-columns.md). Suppose two lists
tie, and the first has no key. Taking the first would report a missing key, and a host that has the reply would be told about the
tie.

A custom proposer can also answer anything, such as one list for the month and another for the rain.

## Decision

- **A proposal names the list once,** by its path from the reply. Each column has its path from the row. So a proposal can't put
  two columns in two lists.
- **Validation finds the list by itself,** with the same code that `checkOutputs` and `readReply` use. Then it compares the
  proposal with what it found. The proposal must have exactly the columns that were asked for, each once. Anything else is
  `invalid_proposal`.
- **The default proposer uses that code too,** so it refuses a tie itself. Its refusals of a series name stage `validate`.

## Consequences

- Good, because `read` and `readReply` give the same rows, or the same refusal, for one contract and reply. If several outputs are
  at fault, they can name different ones, as they can for single values.
- Good, because a wrong proposal, or a remembered one for a list that moved, can only be refused. It never decides what is read.
- Bad, because if a read has both a tie and a wrong proposal, the refusal names the tie. For a single value it can be the other
  way round.
- Bad, because the first read of a series looks for it three times. Later reads look once.

## Revisit when

- Finding the list becomes slow enough to notice in an app.
- A proposer has evidence that validation can't see, and should be able to settle a tie.

## Confirmation

`tests/series.test.ts` runs each contract and reply through `read`, `checkOutputs` and `readReply`, and tries each kind of wrong
proposal. `tests/reuse.test.ts` mixes both kinds of read in random orders. `scripts/planted-bugs.mjs` plants a mistake for each rule.

## Alternatives

- **Take the first match, as for a single value:** a tie could be reported as something else, as above.
- **A full path for each column:** a proposal could then name two lists, and validation would have to compare them.
- **Check the proposal first and find the list from it:** a mistake in that check could return another list.
