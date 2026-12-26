---
created: 2026-12-26
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/67
---

# Read values that sit in lists

Many APIs reply with a list, such as the rainfall for each month. Cladogen can't read a value in one. In this design an app
asks for a series: the columns that it wants, and the one that tells the rows apart. It gets every row of one list, in the
order of the reply. All the values in a row come from the same row of the reply. If one row is wrong, the whole read is
refused. A list also stops blocking a single value that has the same label.
[The agreed order](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md) puts lists last. This design recommends
building them next, before `$ref`, with a rule that refuses a series if a `$ref` could hide another match.

## What is true today

These results come from [the examples](references/weather.mjs), run on `main` at `2d45562` and on a throwaway prototype.

| The caller asks for                                                                                 | Today                     | Proposed |
| --------------------------------------------------------------------------------------------------- | ------------------------- | -------- |
| One value, "Rainfall (median)", that sits in the rows of a list                                     | `incompatible_definition` | The same |
| Every row of that list                                                                              | Can't be asked for        | The rows |
| "Rainfall", where a station has `rainfall: 13`, and `nearby: [{ rainfall: 99 }]` has the same label | `ambiguous_match`         | 13       |

## Proposal

### What the caller asks for

The reply holds two lists, and each row has a month:

```json
{
  "median": [{ "month": 0, "amount": 13 }, { "month": 1, "amount": 20 }],
  "wettest": [{ "month": 0, "amount": 99 }, { "month": 1, "amount": 98 }]
}
```

The app asks for the first one as a single output, with a `key` and its `columns`:

```ts
outputs: [{
  name: 'median',
  key: 'month',
  columns: [
    { name: 'month', label: 'Month', scope: null, type: 'number', unit: 'months' },
    { name: 'amount', label: 'Rainfall (median)', scope: null, type: 'number', unit: 'mm' },
  ],
}];
// { median: [{ month: 0, amount: 13 }, { month: 1, amount: 20 }] }
```

- **A column is an output, as today.** It states a scope, and is a number with a unit or listed text.
- **`key` names the column that tells the rows apart.** `key: null` accepts rows that nothing tells apart. Leaving `key` out
  is `invalid_request`. So is asking for no column besides the key.
- **It works in `read`, `checkOutputs` and `readReply`,** beside outputs that are one value. To read the second list too, add
  another output.
- **An app that wants one month picks it from the rows.**

### How the list is found

1. Each column except the key is looked for in every list of the reply. Exactly one field must match, by the rules for a
   single value.
2. Those columns must all sit in one list.
3. The key is looked for in that list only. So both lists above can call their key "Month".

If two lists both have a "Rainfall", the read is `ambiguous_match`. The app can tell them apart by the name of the list, with
`contexts: { Median: ['median'] }` and the scope `Median` on each column. An ID must still be unique among all lists.

A `ReadError` about one column names it in `target.column`.

### What the publisher declares

Nothing new. The schema says `type: array`, and its `items` say `type: object` and list `properties`. Each column has a
`title`, and a unit or a list of values. The list is the whole reply, or is reached through objects that list their fields.
A field in an object inside a row can be a column too.

The contract would advise a publisher to:

- give each list's columns their own labels, such as "Rainfall (median)". The key can have the same label in every list;
- never repeat a key in a list, or leave it null;
- give the values a new label if the rows start to be about something else, such as when a list of months becomes a list of
  months for each station. **Cladogen cannot detect this.** If the months then repeat, the key refuses the reply.

### When a read is refused

| The reply holds                                                                 | Result                                    |
| ------------------------------------------------------------------------------- | ----------------------------------------- |
| Rows in another order, or a month missing between two rows                      | The rows, as they are                     |
| An empty list                                                                   | `[]`                                      |
| More fields in a row than the caller asked for                                  | The rows                                  |
| `null` for a column that the contract says may be null                          | The rows, with that `null`                |
| Two rows with one key, or a row whose key is `null`                             | `invalid_reply`                           |
| A row with a column missing or of the wrong type, or a row that isn't an object | `invalid_reply`                           |
| No list, or `null` in its place                                                 | `invalid_reply`                           |
| A listed word that the caller doesn't accept                                    | `incompatible_definition`, as for a value |

| The contract holds                                                                             | Result                                        |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------- |
| The list or a field at a new path, with the same labels                                        | The rows                                      |
| `if`, `then` or `else` beside the reply's fields                                               | The rows. They are compared, but not followed |
| Two lists with the wanted label, or two fields in a row with the key's label                   | `ambiguous_match`                             |
| The wanted columns in different lists                                                          | `incompatible_definition`                     |
| A list in a list, a list of plain numbers, a list that may be null, or rows that use a `oneOf` | `incompatible_definition`                     |
| No column with the label                                                                       | `no_match`, or `removed` if a notice says so  |
| A `$ref` that [could hide a match](#build-lists-next-before-ref)                               | `invalid_publication`                         |

### Memory and time

[The examples](references/weather.mjs) also time a reply of six lists with four columns each. These are the median and the
longest of 40 runs, in ms, on a busy desktop computer. Other work on it changed the times by a factor of two or more between
runs. A phone was not tested.

| Rows in each list, and size of the reply | `JSON.parse` | `checkOutputs` | `readReply`, all six | A new `read`, all six |
| ---------------------------------------- | ------------ | -------------- | -------------------- | --------------------- |
| 361, 149 KB                              | 1.2 to 4.7   | 12 to 33       | 11 to 21             | 16 to 21              |
| 721, 302 KB                              | 1.2 to 1.5   | 4.4 to 7.0     | 12 to 16             | 19 to 25              |
| 7,201, 3.1 MB                            | 25 to 35     | 10 to 18       | 56 to 74             | 36 to 90              |

The time to check the contract does not depend on the number of rows. The rest grows with them. The result is a copy. For
3.1 MB of JSON it took 2 to 4 MB of memory, and for 302 KB it was too small to measure well. There is no limit on the number
of rows, because the host already holds the whole reply.

## What changes for callers

### Reads that work today

None is refused, and none returns another value, in any of [the checks](#how-this-was-checked). Some that are
`ambiguous_match` today would return the single value.

### Wrong results that become possible

- **The single value starts to mean something else.** Suppose the API begins to reply with a regional hub and puts the wanted
  station under `nearby`. The app gets the hub's rainfall with no warning. Today, the list's label makes it a tie.
- **The rows start to be about something else,** and the labels stay the same. Nothing notices, unless the key then repeats.
- **The app joins two series by position.** Row 5 of one list may be another month than row 5 of the other. The documentation
  has to say to join by the key.
- **A month is missing.** Cladogen doesn't know which months to expect. The app sees the gap, because each row has its month.

### What stays the same

- **Two single values still tie,** even if one is in another object, such as a station's `parent`. So does a value in a map or
  a combined schema.
- **An ID or a removal notice still covers the whole reply.** Suppose a publisher removes a list's "Rainfall", and a single
  "Rainfall" stays. A notice for the list then refuses reads of the single value, as `invalid_publication`. The publisher
  gives the one that stays its own label, or leaves the notice out.

## What it opens

This is the share of fields in four [public API documents](../../research/experiments/public-apis/README.md) that Cladogen
could read, if each had a label, each number had a unit and the host had filled in every `$ref`.
[A script](references/count-lists.mjs) counted them.

| API          | Numbers and listed text | The same, with lists | With dates, booleans and free text too, without and with lists |
| ------------ | ----------------------- | -------------------- | -------------------------------------------------------------- |
| GitHub       | 13%                     | 21%                  | 49% and 77%                                                    |
| Stripe       | 20%                     | 23%                  | 49% and 56%                                                    |
| DigitalOcean | 9%                      | 14%                  | 37% and 59%                                                    |
| Twilio       | 22%                     | 26%                  | 70% and 99%                                                    |

- **Lists in lists would add little:** about 3 points at most, with every kind of field.
- **Many rows would have no key at first.** Of the 962 lists of objects that this design can reach, 242 have a number called
  `id`, and 232 have an `id` that is free text. A date can't be a key until dates can be read.
- **Until `$ref` is followed, or the host fills it in, a series opens almost nothing here.** 94% to 100% of these GET
  replies have one.

The stage record's shares are higher for some of these. Its script also counts some fields that Cladogen can't read, such as
one behind an `anyOf`.

## Decisions

### Ask for a whole list and some of its columns

- **Rejected: one row, by its key.** An app that draws a chart needs every row, and one that needs a single row can pick it.
  It can be added later.
- **Rejected: every field of a row.** The caller would get values that it never named, so nothing would check their labels.
- **Rejected: one list of values for each column.** The app would have to join them by position, which is how a value ends up
  with another row's month.

### Make the caller say what tells the rows apart

The publisher's document has no standard way to say it, and Cladogen should not guess it from a name such as `id`. So the
caller names a column, and Cladogen refuses a reply in which it repeats or is null.

- **Rejected: always require a key.** Some lists have none, or one that can't be read yet. An app that only adds the amounts
  up doesn't need one.
- **Rejected: let the caller leave `key` out.** An app that joins by month would lose the check through a mistake in its own
  request. [A missing scope](../../decisions/2026-12-25-read-outputs-that-declare-no-scope.md) is refused for the same reason.

### Look for the key only where the other columns are

Six lists that are each by month will usually all say "Month".

- **Rejected: require the key's label to be unique in the reply.** The publisher would have to write "Month (median)" for each
  list, only for Cladogen.
- **Rejected: choose the list in which all the columns fit best.** Two lists have a "Rainfall", and only one also has the
  "Snowfall" that the app asks for. If "Snowfall" moved to the other list, the app would silently get the other rainfall too.

### Refuse the whole read for one bad row

A chart with a row missing looks complete. The host can read the other lists from the same reply without this one.

- **Rejected: leave the row out,** or mark it. Each app would have to check for it, and one that forgets shows a wrong total.

### Return the rows in the order of the reply

- **Rejected: sort by the key.** Listed text has no order that Cladogen knows, and the order can mean something, such as a rank.
- **Rejected: refuse rows that are out of order.** JSON Schema can't say that a list is sorted, so the reply breaks no
  promise. The documentation says to sort by the key if the order matters.

### Do not let a list block a single value

The maintainer agreed this on 2026-12-26. A request says whether it wants one value or a series, so a field that sits in a list
can never be the single value that was asked for, and the reverse. Only fields in the same number of lists can tie.

This changes [the design for shared definitions](../2026-12-26-follow-shared-definitions/README.md#a-definition-that-holds-itself),
which left it open. A `Station` that lists nearby `Station`s no longer ties with itself, so "Rainfall" gives the outer
station's. One that holds a single `parent` station still ties.

- **Rejected: keep the tie, as now.** It would refuse the regional hub, above. But an app could not read a station's rainfall
  once the publisher adds a list of nearby stations, although the request says which one it wants.

This also covers the title of a list itself, and a list that may be null, however the schema says so:

- **The title of a list of rows** matches nothing. It names a group, like
  [the title of an object](../../publisher-contract.md#everything-else-in-the-document).
- **The title of any other list,** such as one of plain numbers, names what is in it. It can tie with a column, but not with a
  single value.

### Build lists next, before `$ref`

The order can change if ["a host needs a later kind of field, and never has a `$ref` in its
contracts"](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md#revisit-when). A host needs lists now. Its contract has
`$ref`s, but none in the parts that a read compares.

The danger is a second list that hides behind a `$ref`: the app would get the wrong series. So until `$ref` is followed, **a
series is refused as `invalid_publication` if there is a `$ref`, `$dynamicRef` or `$recursiveRef` in the compared part of the
reply, or if a path is a `$ref`.** The host can fill them in first. The build of `$ref` replaces this rule with its own.

Lists need nothing from free text or dates. Those only add kinds of column.

- **Rejected: wait for `$ref`.** It would open more contracts, but not this host's, and the rule already closes the gap.
- **Rejected: skip the rule,** because a single value has the same gap today. Tightening that would stop reads that work. A
  series has no readers yet, so being strict costs nobody.
- **The cost:** the wrong results that a hidden duplicate can cause for a single value stay open for longer.

If this is agreed, the stage record gets this note:

> 2026-12-26: Lists are built before `$ref`, because a host needs them and has no `$ref` in what is compared. Until `$ref` is
> followed, a series is refused if one could hide a match. The rest of the order is unchanged.

## How this was checked

The prototype is [a patch](references/prototype.patch) to `src` at `2d45562`. It is evidence, not a draft to merge.

| Check                                                                                                          | Compared                                | Wrong |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----- |
| [Public documents](references/check-public.mjs), with a label and unit added to each field: every list of rows | 757 lists, with 16,839 values           | 0     |
| The same documents: every single value, against `main`                                                         | 2,576 reads                             | 0     |
| The same documents: which fields can be read, against [the separate count](references/count-lists.mjs)         | 3,312 fields and lists                  | 0     |
| [Random contracts and replies](references/check-random.mjs), against a second statement of the rules           | 441,072 reads, of which 34,510 returned | 0     |

- **Single values:** 2,060 of the 2,576 are the same as on `main`, and 333 are refused by both. The other 183 are ties on `main`
  with a list, if each field is labelled with its own name.
- **The random check notices mistakes.** It failed for each of ten planted bugs, such as a value from the next row, a repeated
  key, and columns from two lists.
- **616 of the 620 existing tests pass unchanged.** The other four expect a list to tie with one value.
- **Left out:** 153 of Stripe's replies, which are too large to write out.
- **Checked only by examples:** IDs over several reads, removal notices, `contexts`, `$ref`s and reads that Cladogen sends. The
  random check compares refusals, but not their codes.

To repeat it, build both libraries, then run each script as its first lines say:

```sh
root=$(git rev-parse --show-toplevel) && work=$(mktemp -d) && mkdir "$work/main" "$work/prototype"
git archive 2d45562 src | tar -x -C "$work/main"
git archive 2d45562 src | tar -x -C "$work/prototype"
patch -d "$work/prototype" -p1 < "$root/dev_docs/designs/2026-12-26-read-values-in-lists/references/prototype.patch"
for name in main prototype; do
  "$root/node_modules/.bin/tsc" --ignoreConfig --strict --skipLibCheck --module Node16 --target ES2022 \
    --rewriteRelativeImportExtensions --rootDir "$work/$name/src" --outDir "$work/$name/out" "$work/$name/src/index.ts"
done
```

## Not decided here

Each of these is refused for now, so it can be added without breaking a read.

- **One row by its key,** and a key made of several columns, such as a station and a month.
- **Lists of plain values,** lists in lists, and rows of different shapes.
- **A list that may be null.** The build could return `null` for it, but no host needs that yet.
- **A key that the publisher declares.**
- **A list whose name depends on the request,** such as one for each percentile that the caller sends. That is
  [issue #35](https://github.com/bestdan/cladogen/issues/35).

## Order of work

Each needs the maintainer's approval. Merging this design approves none of them.

1. **Stop a list from tying with one value.** This is small, and useful alone. It changes the four tests above. The random
   publications in `tests/reuse.test.ts` get a list with the wanted label.
2. **Read a series from a reply that the host has,** with `checkOutputs` and `readReply`, and the rule for `$ref`. A request for
   a series gets its own type, because widening today's types stops callers from compiling. Its result type has the rows.
   The build should report the time on a phone.
3. **Read a series that Cladogen asks for,** with `read`, `propose` and `validate`. A custom proposer names the list's path once,
   and each column's path from the row. A proposal must have exactly the columns that were asked for, each named once.
   Anything else is `invalid_proposal`. The proof shows how each column matched. Until then, `read` refuses a series as
   `invalid_request`.
4. **Check it on real documents.** The [public API check](../../research/experiments/public-apis/README.md) reads lists too. It
   changes no code in `src`.

Each build plants a bug for [every rule that a test can confirm](../../verification.md): a value from another row, a repeated or
null key, a key from another list, columns from two lists, a list in a list, and a `$ref` that is skipped.

## Graduation

- **Decision records:** one for each choice above. The one about a list and a single value narrows
  [comparing what is not read](../../decisions/2026-12-23-compare-what-is-not-read.md). The stage record gets the note above.
- **Conventions:** `dev_docs/publisher-contract.md` gets what a list must declare and the advice above.
  `dev_docs/read-failures.md` gets the new conditions. `README.md` gets how to ask for a series, to sort and join by the key,
  and what a gap means. `dev_docs/direction.md` drops lists from its limits.
