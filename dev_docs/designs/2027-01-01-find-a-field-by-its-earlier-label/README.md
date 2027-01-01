---
created: 2027-01-01
status: proposed
---

# Find a renamed field by the labels it had before

When a publisher renames a field, an app that restarts is refused, because it knows only the old label and has forgotten the
field's ID. This design lets the publisher list the old labels beside the new one, in `x-earlier-labels`. A caller that asks for an
old label then finds the field, if the unit and scope still match. Nothing has to be saved on the device, and an app
whose version of Cladogen reads the list needs no update for a rename. An app built with an earlier version ignores the list, so it
behaves as it does today until it is updated once.
The list also exposes a label that was reused, which today can return the wrong value. The cost is a new promise that Cladogen can't
check: a listed label must still mean the same thing.

## What is true today

**A rename is followed only by a session that has already read the field.** The ID is what links the two labels, and
[a session forgets it on restart](../../publisher-contract.md#what-a-session-remembers). An old copy of the app that is installed
after the rename never learns it. This is the first gap listed in
[how far away the goal is](../../direction.md#how-far-away-it-is).

**The contract can already say this about a field that is gone, but not about one that is still there.** A
[removal notice](../../publisher-contract.md#removing-something-on-purpose) lists every label that a removed field has had. So a restarted app
learns that a removed field is gone, but not that a renamed one is still there.

**A reused label is worse than a refusal.** If a field is renamed and another one with the same unit and scope takes its old label,
a new session returns the other field. Nothing in the contract shows that the label moved.

The idea came from [Stripe's version changes](https://stripe.com/blog/api-versioning). Stripe records each breaking change as data, and
uses it to turn a new reply into an old one and to write its changelog. Here the record goes in the contract, and the client uses it.

## Proposal

### What a publisher writes

`x-earlier-labels` is a list of text, beside the label that replaced them:

```json
"depth": {
  "title": "Accumulated precipitation",
  "x-earlier-labels": ["Precipitation amount"],
  "x-unit": "mm",
  "x-scope": "Observed"
}
```

It works for the three things that have a label: an operation (`summary`), a parameter (`description`) and an output or a column
(`title`). It needs no ID. A list that isn't all text counts as no list, as for a malformed notice.

### What a caller sees

Nothing changes in the request. Each case below is a new session that asks for "Precipitation amount" in mm, scope `Observed`. The
renamed field holds 14 and the other field holds 15.

| The new contract                                            | Today                   | Proposed                  |
| ----------------------------------------------------------- | ----------------------- | ------------------------- |
| Renames the field, with no list                             | `no_match`              | `no_match`                |
| Renames the field, and lists the old label                  | `no_match`              | **14**                    |
| Does the same to the operation or the input                 | `no_match`              | **14**                    |
| Gives the old label to another field, with no list          | **15, the wrong field** | **15, the wrong field**   |
| Gives the old label to another field, and lists it          | **15, the wrong field** | `ambiguous_match`         |
| Lists the old label on two fields                           | `no_match`              | `ambiguous_match`         |
| Lists the old label, and changes the unit or the scope      | `no_match`              | `incompatible_definition` |
| Lists the old label, and has a removal notice for it        | `removed`               | `invalid_publication`     |
| **Changes what the field means, and leaves the list there** | `no_match`              | **14, the wrong measure** |

The last row is [the new risk](#list-only-labels-that-still-mean-the-same).

`proof.outputs` from `validate()` says `earlier` for such a match, beside `label`, `id` and `catalog`. `describeReply` already passes
the list through in [`extra`](../../publisher-contract.md#reply-extension-keys).

### What a publisher must promise

1. **List a label only if the field still means what it meant under that label.** When the meaning changes, give the field a new label,
   empty the list, and add a [removal notice](../../publisher-contract.md#removing-something-on-purpose) with the old labels, because the
   old measure is gone. An old app is then told `removed` in a new session. A session that already knew the field's ID is refused as
   `incompatible_definition`, because the ID has a new meaning version. Don't give the old labels to another field while apps that ask
   for them may still be in use. With a notice, such a read is refused as `invalid_publication`. Without one, the app reads the new field
   as the old measure, if the kind, unit and scope match. An input has no removal notice, so only this promise protects it.
2. **Never use a listed label for something else** of the same kind, unit and scope. An app whose version of Cladogen reads the list is
   then refused. An app built with an earlier version ignores the list, and reads the other field as the old measure without an error.
   An input has no unit or scope, so for an input this covers every parameter of the operation, even an optional one or one of another
   type.
3. **Keep a label in the list while apps that ask for it may still be in use,** unless the field's meaning changes. Cladogen can't tell
   when the last one is gone, so the publisher decides.
4. **If a field is split, list the old label on at most one of the parts,** and only if that part is the same measure.
5. **If the field is later removed,** put its current label and every earlier one into the removal notice, as
   [the contract asks today](../../publisher-contract.md#removing-something-on-purpose). That includes a label that you dropped from the
   list, so keep your own record. If something live uses one of those labels, give it a label of its own, or reads of it are refused.

A check in the publisher's CI can find most mistakes by comparing two contracts. It looks for an operation, input or output that no
longer has a label it had, even if something else has that label now. A person then either confirms the rename and the check adds the
old label to the list, or confirms a new meaning and the check requires an empty list and, for an output or an operation, a removal
notice. If something else took the label, the check also requires that to have a label of its own.
[Issue #29](https://github.com/bestdan/cladogen/issues/29) already asks whether to recommend such a check.

## Evidence

The results in the table come from [a script](references/cases.mjs), run on `main` at `f84d89a` and on
[a prototype](references/prototype.patch). The prototype is evidence, not a draft to merge.

- **All 1,191 existing tests pass on the prototype, unchanged.** None of their contracts has a list, so this shows only that contracts
  without one read as before.
- **A session that finds a field by the list learns its ID.** It still reads the field if the next contract drops the list, and refuses
  it as `incompatible_definition` if the meaning version changes.
- **The prototype breaks two rules of this design,** so the build has to add them. It ignores a list inside an `allOf`, where it should
  count for a tie. It also finds an operation by its list when the operation has no `summary`, where a list with no current label beside
  it should never select.
- **Not checked:** columns of a series, text, replies that the host already has, a list inside an `anyOf` or `oneOf`, random
  contracts, and the time a read takes.

To repeat the cases:

```sh
root=$(git rev-parse --show-toplevel) && work=$(mktemp -d) && mkdir "$work/main" "$work/prototype"
design="$root/dev_docs/designs/2027-01-01-find-a-field-by-its-earlier-label"
git -C "$root" archive f84d89a src | tar -x -C "$work/main"
git -C "$root" archive f84d89a src | tar -x -C "$work/prototype"
patch -d "$work/prototype" -p1 < "$design/references/prototype.patch"
for name in main prototype; do
  "$root/node_modules/.bin/tsc" --ignoreConfig --strict --skipLibCheck --module Node16 --target ES2023 \
    --rootDir "$work/$name/src" --outDir "$work/$name/out" "$work/$name/src/index.ts"
done
node "$design/references/cases.mjs" "$work/main/out" "$work/prototype/out"
```

## Decisions

### Put the history in the contract, and don't save it on the device

Saving what a session learned would also survive a restart, but only on a device that had read the field before the rename. A list
works on a first read too, and the publisher can correct it without an app update.

Saving sessions stays useful for other reasons, such as noticing that a meaning version changed. This design doesn't replace it.

### Refuse a tie between an old label and a current one

If one field has the label now and another had it before, the read is refused. Preferring the current label would return the wrong field
to every old app, which is today's fault. Cladogen can't tell an old app from a new one that means the current field.

So a new app can't ask for the current field by that label either. The publisher can fix that by giving the field a label of its own. An ID
that the session already knows still settles the tie, as it does now.

### Keep one main label for each ID in a session

If a field has an ID, a session that has read it under one main label refuses a request with another main label, as `invalid_publication`.
[That rule exists today](../../publisher-contract.md#what-a-session-remembers), but a list makes it easier to meet. Today a session that asks
by the old label gets `no_match`, and can then read the field by the new one. With a list the old label works, and the new one is then
refused. Without an ID, both work.

The limit stays, because Cladogen can't tell new wording from a reused ID. An app that uses both labels keeps one as the main label and
adds the other as an alias, which works on the prototype.

### List only labels that still mean the same

This is the main cost. If a publisher changes what a field means and forgets to empty the list, an old app gets the wrong measure where
it was refused before. Cladogen can't detect it in a new session. It is the same kind of mistake as reusing an ID, but it reaches every
new session instead of only those that know the ID.

Each entry could also name the meaning version that it belongs to, as in `{ "label": "…", "version": "1" }`, so that a changed version
would switch off the old entries. That would catch a publisher who changes the version and forgets the list. It is rejected because it
makes IDs necessary for a list, and because a publisher's own check can catch the same mistake by comparing two contracts.

### Read the list only beside the label that replaced the old ones

With a `$ref`, a title beside it [replaces the definition's](../../decisions/2026-12-27-read-a-reference-by-its-nearest-title.md). The list
follows the same rule: only the one written beside the nearest label can find the field. Any other list is still compared, so it can
cause a refusal but can't select. Otherwise a use with its own title, such as "Rainfall today", would also answer to every old label of the
shared definition.

This also gives a publisher a way to add a title beside a `$ref` without refusing old apps, by listing the definition's title next to
it. In OpenAPI 3.0, words beside a `$ref` [aren't read](../../decisions/2026-12-27-do-not-read-words-that-openapi-3-0-ignores.md), so
neither is the list.

A list stated in an `allOf`, `anyOf` or `oneOf` follows the rule for titles there: it counts for ties and never selects.

### Use a new key instead of the alias catalog

The [alias catalog](../../usage.md#use-a-publishers-alias-catalog) can also match old wording. But it is a separate document, needs IDs and
new facts for each contract version, can't find text or a series, and isn't used by session reads. The list is in the document that the
app already downloads, and stays true from one version to the next.

### Call them earlier labels, not synonyms

A general list of synonyms would invite loose wording, such as "Rain" for a field that holds all precipitation. An earlier label is a fact
about the past that a person or a tool can check against an old contract.

## Not decided here

- **How long to keep a removal notice.** The publisher contract says "for good". The reason is the same as for a list, so the same limit
  may fit: while apps that ask for the old label may still be in use.
- **A change of scope or unit.** Adding `x-scope` to a field still refuses callers that use `null`, and a scope that comes from the
  description or the name of the holder is still lost when that wording changes.
- **An `operationId` that changed.** A host that makes its own call names the operation by its ID, not by a label.
- **Whether Cladogen ships the publisher's check,** or only describes it.
- **Serving old contract versions,** which is the other half of what Stripe does.
- **The alias catalog's future,** if this makes it unnecessary.

## Agreed by the owner

On 2027-01-01 the owner agreed to two things that this design needs:

1. **The risk of a forgotten list is acceptable.** An old app keeps working through a rename, and in return a forgotten list can return
   a wrong measure. The publisher already makes the same kind of promise about units and IDs.
2. **The `follow-changes` promise may change.** It now says that the evidence is a label that the caller accepts or an ID that the session
   has learned. It will say "a label that the caller accepts, whether the field has it now or the publisher lists it as an earlier one,
   or an ID that this session has already learned".
   [No other promise](../../promises.md) changes. The pull request that builds this changes the entry.

## Graduation

- **Decision records:** one for each choice above.
- **Conventions:** `dev_docs/publisher-contract.md` gets the key and the five promises. `dev_docs/promises.md` gets the new wording and
  planted bugs: a listed label is ignored, a current label wins a tie with an earlier one, and a list on a replaced title selects.
  `dev_docs/read-failures.md` gets the new ties. `dev_docs/usage.md` gets `earlier`. `dev_docs/overview.md`, `dev_docs/direction.md` and
  `README.md` say that a restarted app follows a rename if the publisher lists the old label and the app's version of
  Cladogen reads the list.
- **Tests:** the random contracts in `tests/reuse.test.ts` get lists. The build also runs
  [the longer search and the real documents](../../verification.md), because it changes how labels are read.
