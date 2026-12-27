---
created: 2026-12-26
status: accepted
convention: ../publisher-contract.md
---

# Do not let a list block a single value

> [!NOTE]
> 2026-12-26: An app can now [ask for the rows of a list](2026-12-26-read-a-whole-list-by-its-columns.md). Its columns tie only with
> other fields in a list, the same one or another. Reads of a single value are unchanged.

## Context

[Cladogen compares what it can't read](2026-12-23-compare-what-is-not-read.md), so that a second match is never hidden. That
made a list tie with a single value. Suppose a weather station has `rainfall: 13`, and the publisher adds
`nearby: [{ "rainfall": 99 }]` with the same label. An app that asks for "Rainfall" was then refused as `ambiguous_match`. Yet the
app asks for one value, and the rows hold several.

## Decision

Only fields in the same number of lists can tie. Every read asks for a single value today, so a list, and anything in one, never
competes with it. A value that is only in a list is still refused as `incompatible_definition`.

- **Anything that may be a single value still ties.** That includes one in another object, such as a station's `parent`, in a map
  or in a combined schema.
- **A list that may be null is a list,** however the schema says so. If the schema leaves room for any other value, or a `$ref`
  hides what it is, it still ties.
- **The title of a list of rows matches nothing.** It names a group, like the title of an object. The title of any other list
  names what is in it, so it can't tie with a single value either.
- **IDs and removal notices still cover the whole reply.** An ID that is also in a list is a repeated ID. A notice for a list's
  label also covers a single value with that label.

This narrows the record above. The rest of it is unchanged.

## Consequences

- Good, because a publisher can add a list without stopping the apps that read a single value with its label.
- Good, because a definition that lists itself, such as a station that lists nearby stations, no longer ties with itself. One that
  holds a single instance of itself still does.
- Bad, because the single value can start to mean something else without a warning. Suppose the reply begins to describe a
  regional hub, and puts the wanted station under `nearby`. The app then gets the hub's rainfall. Before, the list made it a tie.
- Bad, because if a definition has an ID and lists itself, its ID is repeated, and the read is still refused.

## Revisit when

- A publisher moves the value that an app reads into a list, and leaves another in its place under the same label.
- An app can ask for the rows of a list. Then a field in one list ties with a field in another.

## Confirmation

`tests/lists.test.ts` covers each way to write a list, each thing that still ties, IDs and notices. `tests/reuse.test.ts` puts
lists with the wanted label in its random publications. `scripts/planted-bugs.mjs` plants a mistake for each rule.

## Alternatives

- **Keep the tie:** it catches the regional hub. But no app could read a station's rainfall once a list has its label,
  although the request says which one it wants.
- **Let the caller rule the list out,** with wording in `contexts`: it works only if the caller knows about the list in advance.
