---
created: 2026-12-26
status: accepted
convention: ../publisher-contract.md
---

# Read a whole list by the columns the caller names

> [!NOTE]
> 2026-12-27: `read` can now ask for a series too. It returns the same rows as `readReply`.

## Context

Many APIs reply with a list, such as the rainfall for each month, and an app that draws a chart needs every row. The rows don't
say which list the app means. A reply can also hold several lists that use the same words.

## Decision

An app asks for a series: one output with the columns that it wants. Cladogen returns every row of one list, and all the values
in a row come from the same row of the reply.

- **A column is matched like a single value,** by its label or trusted ID, scope, type, and unit or words. Exactly one field
  among all the lists of the reply must match. The key is
  [looked for only beside the other columns](2026-12-26-look-for-the-key-beside-the-other-columns.md).
- **The columns must all be in one list.** If they aren't, the read is refused as `incompatible_definition`.
- **Only a list of objects can be read.** A list in a list, a list of plain values, one that may be null, or one with rows of
  different shapes is refused.
- **Only a reply that the host already has can be read this way,** with `checkOutputs` and `readReply`. Until `read` can do it
  too, it refuses a series as `invalid_request`.

## Consequences

- Good, because a list can move or be renamed without a change to the app.
- Good, because the app gets only values that it named, and Cladogen has checked the meaning of each.
- Bad, because an app that wants one row gets them all, and picks it.
- Bad, because the rows can start to be about something else, such as each month for each station, while the labels stay the
  same. Nothing notices that unless [the key](2026-12-26-make-the-caller-name-the-key.md) then repeats.

## Revisit when

- An app needs one row of a list that is too long to return whole.
- An app needs a list of plain values, or a list in a list.

## Confirmation

`tests/series.test.ts` covers where a list and its columns can be, and each thing that is refused. `tests/reuse.test.ts` reads
series from its random publications. `scripts/planted-bugs.mjs` plants a mistake for each rule.

## Alternatives

- **One row, by its key:** a chart needs every row, and an app that needs one can pick it. It can be added later.
- **Every field of a row:** the app would get values that it never named, so nothing would check their labels.
- **One list of values for each column:** the app would join them by position, which is how a value ends up with another row's
  month.
