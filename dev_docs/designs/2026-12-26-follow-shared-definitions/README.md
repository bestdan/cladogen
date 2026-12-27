---
created: 2026-12-26
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/57
---

# Follow shared definitions

> [!NOTE]
> 2026-12-27: [Steps 1 and 2](#order-of-work) are built. The
> [publisher contract](../../publisher-contract.md#a-shared-definition) says what is followed, and each choice has a decision record.
> Step 3, the check on real documents, is not started. When it lands, this design is deleted.

A publisher can write a definition once and point to it with `$ref`. Cladogen does not follow one, which goes wrong in two
ways. Moving the wanted field into a shared definition stops every installed app, and a second field with the same label can
hide behind a `$ref`, so that a caller gets the wrong value. This design follows every `$ref` that gives a path inside the
document, such as `#/components/schemas/Rainfall`, and gives the same answer as if the publisher had written each definition
out in place. A definition that can be reached twice counts twice, so it is a tie unless the caller says which one it means.
A `$ref` that cannot be followed refuses any read it could affect. This is
[stage 2 of the agreed order](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md).

## What is true today

These results come from [the examples](references/weather.mjs), run on `main` at `22fa155` and on a throwaway prototype. The
caller asks for "Rainfall" in mm. A correct answer is 13.

| The contract                                                                 | Today                 | Proposed              |
| ---------------------------------------------------------------------------- | --------------------- | --------------------- |
| **Moved:** the field is now `{ $ref: Rainfall }`                             | `invalid_publication` | 13                    |
| **Hidden duplicate:** the observation is behind a `$ref`, the forecast isn't | **99, the forecast**  | `ambiguous_match`     |
| **Used twice:** `today` and `yesterday` are both `Day`                       | `invalid_publication` | `ambiguous_match`     |
| The same, and the caller asks for the scope `today`                          | `invalid_publication` | 13                    |
| **Holds itself:** a `Station` lists nearby `Station`s                        | `invalid_publication` | `ambiguous_match`     |
| **Another file:** `forecast` is `{ $ref: 'forecast.yaml#/Day' }`             | 13                    | `invalid_publication` |

A host can fill in each `$ref` before a read, but not always. 149 of Stripe's 273 GET replies are too large to write out.

Four of the [public API documents](../../research/experiments/public-apis/README.md) (GitHub, Stripe, Twilio and
DigitalOcean) hold about 28,000 `$ref`s. All of them point inside the same document, and none has anything written beside
it. They point to replies, parameters and schemas, but never to a whole path.

## Proposal

### What is followed

| Where the `$ref` is                                                                    | What happens                                                                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| The schema of a reply or a parameter, or any field, list or combined schema in one     | Followed                                                                                                                       |
| A whole reply, parameter or path                                                       | Followed, if only words or `x-` keys are beside it. With anything else, such as `required` or `headers`, it cannot be followed |
| Under `not`, in another operation's reply, or in an unused definition                  | Ignored, as now. A read does not compare those parts                                                                           |
| To another file or website                                                             | [Cannot be followed](#refuse-if-a-reference-that-cannot-be-followed-could-hide-a-match)                                        |
| To nothing, or round in a circle without reaching a definition                         | Cannot be followed                                                                                                             |
| To a name that `$anchor` sets, such as `#rainfall`                                     | Cannot be followed                                                                                                             |
| In a schema: `$dynamicRef`, `$recursiveRef`, or a `$ref` below an `$id` or through one | Cannot be followed. What they point to depends on more than the document's own layout                                          |

Cladogen still makes no network calls. A host that uses several files has to combine them first.

### What sits beside a `$ref`

The two versions of OpenAPI disagree. In 3.0 a reference
["cannot be extended with additional properties, and any properties added SHALL be ignored"](https://spec.openapis.org/oas/v3.0.4.html#reference-object).
In 3.1 that rule [no longer covers schemas](https://spec.openapis.org/oas/v3.1.1.html#reference-object), so
[other keywords can appear beside a `$ref`](https://json-schema.org/draft/2020-12/json-schema-core#section-8.2.3.1), and
each application decides
[which of two titles to use](https://json-schema.org/draft/2020-12/json-schema-core#section-7.7.1.1).

| Beside a schema's `$ref`                          | OpenAPI 3.1 and later                                                                           | OpenAPI 3.0, or no version |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------- |
| Nothing, or words that Cladogen does not use      | Read by the definition alone                                                                    | The same                   |
| `title`                                           | [Replaces the definition's title](#read-by-the-nearest-title-and-compare-both)                  | Not read, but compared     |
| `x-scope` or a unit                               | Added to the definition's. If they differ, the field cannot be read                             | Not read, but compared     |
| `x-identity`                                      | Used if the definition has none. If they differ, both are compared and the field cannot be read | Not read, but compared     |
| Anything that limits the value, such as `minimum` | Not read, but compared                                                                          | The same                   |

An object that lists its fields is [an exception in every version](#words-beside-an-object-that-lists-its-fields-do-not-affect-them).
A `title`, `x-scope`, unit or `x-identity` beside its `$ref` does not affect the fields inside.

A parameter's label is its `description`. In 3.1 one beside the `$ref` replaces the definition's, as the specification says.
In 3.0, or if there is an `x-identity` beside it in any version, the parameter is compared but cannot be used. If two IDs
differ, both are compared.

An ID must appear once in a scope, so an ID on a definition that is used twice is refused as `invalid_publication` unless
the caller's scope tells the two apart. A shared definition should carry an ID only if each use has its own scope.

A removal notice for something behind a `$ref` is now recognized as contradicting it. The caller gets `invalid_publication`,
and no longer `removed` for a field that is still there. If the `$ref` cannot be followed and nothing else fits, the caller
still gets `removed`, [as already agreed](../../decisions/2026-12-25-report-a-removal-with-its-own-code.md).

### A definition that holds itself

> [!NOTE]
> 2026-12-26: [Lists and single values](../../decisions/2026-12-26-do-not-let-a-list-block-a-single-value.md) changes
> this. A definition that repeats only through a list, as in this example, no longer ties, and "Rainfall" gives Hudson's 13. One
> that repeats through a single object, such as a `parent`, still ties.

```
Station:  name, rainfall ("Rainfall"), nearby: [Station]
Reply:    { name: "Hudson", rainfall: 13, nearby: [{ name: "Albany", rainfall: 99, nearby: [] }] }
```

"Rainfall" fits Hudson's 13 and Albany's 99, so the read is refused as `ambiguous_match`. These three read 13:

- **The app rules out the nearby stations.** It lists `nearby` as wording for another scope, with
  `contexts: { nearby: ['nearby'] }`, and asks for no scope.
- **The app names the station.** If the reply is `{ station: Station }`, it asks for the scope `station`, with
  `contexts: { station: ['station'] }`.
- **The publisher labels them apart.** `nearby` lists a `NearbyStation`, whose field is titled "Nearby rainfall".

Publishers should give each station in such a list a name or ID, as above, so that a person can tell them apart. Cladogen
does not use it to choose one.

### How the work stays bounded

Writing every definition out can take forever. Instead, one pass looks at each `$ref` in the reply, but goes through what is
inside a definition at most twice for each field name that holds it. It counts places that can be read apart from those that
cannot, such as a list. Going through twice is enough to show a tie, and a definition inside itself ends after the second.

| Document     | Largest reply, in schemas visited | Time for one pass, median | Longest |
| ------------ | --------------------------------- | ------------------------- | ------- |
| GitHub       | 1,571                             | 0.2 ms                    | 29 ms   |
| DigitalOcean | 1,179                             | 0.3 ms                    | 70 ms   |
| Twilio       | 50                                | 0.3 ms                    | 12 ms   |
| Stripe       | 18,406                            | 340 ms                    | 1.1 s   |

These times are from a busy desktop computer and an unoptimized prototype, so they are high. A pass that only visits the
schemas, without describing them, took 19 to 35 ms on Stripe's largest reply. A separate script measured that, and is not
kept here. A phone was not tested.

Reading a reply that the host already has takes one pass, and so does repeating a read. A new read through `session.read`
takes more, because it proposes and validates each output alone and then validates them together: 3 passes for one output and
7 for three. In the prototype, three outputs from a typical Stripe reply would take over two seconds. So the build has to share
one pass between the outputs of a read. Nothing is kept between reads, because a host can change its document in place, and 13
existing tests do.

## What changes for callers

### Wrong results that are closed

- A second field, operation or repeated ID behind a `$ref` is no longer missed.
- A field that is still there is no longer reported as `removed` because it moved behind a `$ref` that can be followed.

### Wrong results that become possible

Each of these is refused today, only because of the `$ref`. Each already happens if the publisher writes the definition out.

- **A definition's title can be too general.** If `Rainfall` is used once, under `forecast`, a caller asking for "Rainfall"
  gets the forecast. A caller that lists `forecast` in `contexts` is refused.
- **A tie can end.** If `today` and `yesterday` share a definition and the publisher drops `today`, "Rainfall" becomes
  yesterday's.
- **[Issue #43](https://github.com/bestdan/cladogen/issues/43) reaches further.** A duplicate that has its scope outside an
  `allOf` and its title inside can be missed, and that title may now come from a shared definition.

### Reads that work today and would be refused

- The visible field has a duplicate behind a `$ref`, even in a list or a combined schema. If the caller
  meant the hidden one, the value it gets today is wrong.
- The reply holds a `$ref` that cannot be followed, or a `$dynamicRef` or `$recursiveRef`.
- A required parameter has a `$dynamicRef` or `$recursiveRef` in its schema.
- A path in the document is a `$ref` that cannot be followed, or leads to a second operation with the same label or ID.

In the four documents, `main` reads 354 fields if each definition gets its own label, and all 354 are still read. If each
field is labelled by its own name, 3 of 353 become ties, all in GitHub, because each has a second
field with the same name behind a `$ref`.

### What it opens

Of 2,093 number fields that sit in plain objects in those documents, 1,560 can be read, if each definition has its own label
and a unit. 313 are ties only because a definition holds itself, almost all in Stripe. The other 220 are used in several
places. A caller could still read some of either group by giving a scope, which was not measured.

## Decisions

### Answer as if each definition were written out

Moving a definition should not change what an app reads. So a definition used in two places is a tie, and so is one used in
one place and in a list, as [an unreadable match already is](../../decisions/2026-12-23-compare-what-is-not-read.md).

- **Rejected: count a shared definition once.** `today` and `yesterday` would look like one field, and Cladogen would have to
  pick a day.
- **Rejected: leave it to the host.** It would have to repeat what the contract says, some replies are too large to write
  out, and a host that does not do it gets no warning.
- **Rejected: refuse any reply with a `$ref`.** It would close the gap in a smaller change, but it stops reads that work, and
  94% to 100% of GET replies in those four documents have one.

### Count a definition that holds itself as a tie

The maintainer agreed this on 2026-12-26.

- **Rejected: use the outermost one.** It reads the 313 more fields above. But if the publisher wrote one level of `nearby`
  out in full, the same read would become a tie. And if the API began to reply with a regional hub and put the wanted
  station under `nearby`, the app would get the hub's rainfall with no warning. Of the 313, 250 repeat through a single
  object, such as a station's `parent`, where the second value is as real as the first. (A
  separate script counted those, and is not kept here.) Reading them later would break no
  app, but refusing them later would.
- **The cost:** adding `nearby` to a `Station` that apps already read stops those that did not name a scope.

### Read by the nearest title, and compare both

If the definition is titled "Observed rainfall" and its use is titled "Forecast rainfall", the field can be read only as
"Forecast rainfall". The title it replaces still counts as a possible match, so asking for it is refused.

- **Rejected: accept either title.** A caller asking for "Observed rainfall" would get the forecast.
- **Rejected: forget the title that is replaced.** If only `today` gets its own title, "Rainfall today", a caller asking for
  "Rainfall" would silently get yesterday's.

### Do not read a field if OpenAPI 3.0 says to ignore what is beside it

If a 3.0 publisher writes `x-scope: Forecast` beside a `$ref` to the rainfall itself, the specification says to ignore it, but
the publisher plainly meant something. So the field is not read. It is compared both with and without those words.

- **Rejected: ignore it, as 3.0 says.** A caller that asks for no scope would get a value marked as a forecast.
- **Rejected: treat 3.0 like 3.1.** It would read a field by a title that 3.0 says to ignore.

This costs little: none of the four documents, which are all 3.0, has anything beside a `$ref`.

### Words beside an object that lists its fields do not affect them

If a publisher writes `today: { $ref: Day, x-scope: Forecast }`, the rainfall inside `Day` is read as if the scope were not
there. That is what happens when `Day` is written out in place. The contract says so for
[a scope](../../publisher-contract.md#always-required) and for
[a title](../../publisher-contract.md#everything-else-in-the-document), and the code does the same for a unit and an ID. An
ID there is still compared, and if the definition has another ID, both are.

- **The cost:** a caller that asks for no scope gets a value whose object is marked as a forecast. That is
  [already agreed](../../decisions/2026-12-25-read-outputs-that-declare-no-scope.md) for an object that is written out.
- **Rejected: refuse in OpenAPI 3.0,** as for a single value. The read would then depend on whether the publisher moved
  `Day` into a shared definition.

### Refuse if a reference that cannot be followed could hide a match

Such a `$ref` in the compared part of a reply, or as a path anywhere in the document, refuses the read as
`invalid_publication`. The one exception is [a matching removal notice](#what-sits-beside-a-ref). The publisher or the host
fixes it by putting the definition in the document. An optional parameter that no input names can still have an unreadable
schema, because its name, label and ID are visible.

- **Rejected: skip it, as now.** That is the hidden duplicate again.
- **Rejected: a new code.** The publisher fixes it in the same way as any other `$ref` that cannot be followed.

With this rule, the [extra rule for free text](../2026-12-26-read-free-text/README.md#follow-ref-before-free-text-with-one-exception)
is not needed once this is built.

### Build all of it, next

No host is known to need it now. It comes next because the hidden duplicate returns a wrong value today, and every kind of
field added first would widen that gap. It also ends a harmless change that stops installed apps.

- **Rejected: only make hidden duplicates refuse.** Nearly every real reply would then be refused.
- **Rejected: wait for a host that needs it.** That host might already be getting the wrong value.

## How this was checked

The prototype is [a patch](references/prototype.patch) to `src` at `22fa155`. It is evidence, not a draft to merge.

| Check                                                                                                               | Reads or fields | Wrong |
| ------------------------------------------------------------------------------------------------------------------- | --------------- | ----- |
| [Public documents](references/check-public.mjs), against `main` on a copy with every definition written out         | 13,508          | 0     |
| The same documents, against a separate search for every way to reach a field, which also covers the largest replies | 104,326         | 0     |
| [Random documents](references/check-random.mjs), against `main` on written-out copies                               | 796,672         | 0     |
| The same random documents with one `$ref` that cannot be followed. All must be refused as `invalid_publication`     | 796,672         | 0     |
| [Examples of requests](references/requests.mjs) with a parameter, path or ID behind a `$ref`                        | 41              | 0     |

- **The random check notices mistakes.** It failed for each of four planted bugs: visiting a definition once, ignoring the
  name that holds it, skipping a `$ref` that cannot be followed, and refusing it with another code.
- **155 random reads were refused with another code than on `main`,** a tie instead of a repeated ID or the reverse. A read
  looks for a repeated ID only in the first match, so the code already depends on the order of the fields, and the prototype goes
  through them in another order.
- **614 of the 620 existing tests pass unchanged.** The other 6 have a `$ref` that cannot be followed and expect the old rule.
  Five get another refusal or are now refused. The sixth tries every malformed document, and starts from one that is now
  refused.
- **Checked only by examples:** parameters, paths behind a `$ref`, OpenAPI 3.0's rule, and anything beside a `$ref` except a
  title, which the random documents have. The public documents have nothing beside a `$ref`, are all OpenAPI 3.0, and were
  read as replies the host already has, which ignores parameters.

To repeat it, build both libraries, then run each script as its first lines say:

```sh
root=$(git rev-parse --show-toplevel) && work=$(mktemp -d) && mkdir "$work/main" "$work/prototype"
git archive 22fa155 src | tar -x -C "$work/main"
git archive 22fa155 src | tar -x -C "$work/prototype"
patch -d "$work/prototype" -p1 < "$root/dev_docs/designs/2026-12-26-follow-shared-definitions/references/prototype.patch"
for name in main prototype; do
  "$root/node_modules/.bin/tsc" --ignoreConfig --strict --skipLibCheck --module Node16 --target ES2022 \
    --rewriteRelativeImportExtensions --rootDir "$work/$name/src" --outDir "$work/$name/out" "$work/$name/src/index.ts"
done
```

## Not decided here

- **Whether a match inside a list should count as a tie at all.** It would open 63 of the 313 fields, by the same count as
  the 250 above, and some others. It applies equally to contracts without a `$ref`, so it needs its own decision.
- **A duplicate split across an `allOf`** ([issue #43](https://github.com/bestdan/cladogen/issues/43)).
- **Several files, `$anchor`, `$dynamicRef` and `$id`.** They can be followed later without breaking a read.
- **Combining a path's parameters with an operation's,** which stays as it is.

## Order of work

Each needs the maintainer's approval. Merging this design approves none of them.

1. **Follow references in the reply,** with the tie, title and version rules, and the refusal for one in the reply that cannot
   be followed. It adds shared definitions to the random publications in `tests/reuse.test.ts`, and changes the tests that
   expect the old rule. The outputs of one read share a pass. It should report the time for Stripe's largest reply, and on a
   phone.
2. **Follow parameters and paths,** with the refusal for a path that cannot be followed.
3. **Check it on real documents.** The [public API check](../../research/experiments/public-apis/README.md) reads the documents as
   published. It changes no code in `src`.

The first closes the known wrong result. Until the second, a hidden operation can still be missed.

Each build plants a bug for [every rule that a test can confirm](../../verification.md): visiting a definition once,
stopping at one that holds itself, accepting a replaced title, ignoring the version, and skipping a `$ref` that cannot be
followed.

## Graduation

- **Decision records:** one for each choice above. The one about references that cannot be followed supersedes the `$ref`
  rules in [comparing what is not read](../../decisions/2026-12-23-compare-what-is-not-read.md). The stage record gets a dated
  note.
- **Conventions:** `dev_docs/publisher-contract.md` gets what is followed, what may sit beside a `$ref`, and the advice on IDs,
  general titles and definitions that hold themselves. `dev_docs/read-failures.md` gets the new conditions. `README.md` and
  `dev_docs/direction.md` drop `$ref` from their limits.
