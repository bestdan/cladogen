---
created: 2026-12-27
question: "How many lists in the OpenAPI documents of four public APIs can Cladogen read, and what stops the rest?"
feeds: ../decisions/2026-12-26-read-a-whole-list-by-its-columns.md
---

# Reading the lists of four public APIs

## Question

How many lists in the OpenAPI documents of four public APIs can Cladogen read, and what stops the rest? Do the rows that it
returns ever hold a wrong value?

## Answer

**No read gave a wrong row or crashed. Cladogen can read 557 of the 1,477 lists that plain objects lead to, with every column that
is a number or listed text.** Another 71 can be read without the columns that tie. This takes for granted that each field has a label,
each number has a unit, and the host has filled in every `$ref`. As published, none can be read: no number has a unit, and
each listed text in a row that has a title is in a reply with a `$ref`, which refuses the whole list.

## Method

On December 27, 2026, the [public API check](experiments/public-apis/README.md) read the pinned documents of GitHub, Stripe,
Twilio and DigitalOcean with `src` from `ae33f04`. Its page says how it knows the right rows. A list counts once for each reply that
holds it. The figures below give each definition its own label, and come from `expected.json` in the check's folder. That none can be read
as published comes from a separate search of the documents for units and titles, because the check adds its own.

## What stops a list

| Lists that plain objects lead to                                                               |  GitHub |  Stripe | Twilio | DigitalOcean |       All |
| ---------------------------------------------------------------------------------------------- | ------: | ------: | -----: | -----------: | --------: |
| **Every column is read**                                                                       |     347 |      54 |     42 |          114 |   **557** |
| Two columns, or two lists, share a label                                                       |      90 |      30 |      0 |           39 |       159 |
| The reply has a schema that holds itself, so a `$ref` always stays                             |       0 |      21 |      0 |           20 |        41 |
| Plain values, such as a list of names                                                          |     212 |      46 |      2 |          147 |       407 |
| Rows with no number or listed text in plain objects                                            |      57 |       1 |     19 |          182 |       259 |
| Anything else: items in a combined schema, maps, lists, not described, or that hold themselves |      26 |       1 |      0 |           27 |        54 |
| **All**                                                                                        | **732** | **153** | **63** |      **529** | **1,477** |

- **`$ref` comes before all of these.** A series was asked for in each of the 1,566 GET operations as published. In 1,486 of them
  (95%) a `$ref` refused it.
- **The 159 ties come from one definition used in several places.** With the parent's name as the scope, 40 of these lists can be read whole. Without the columns that tie, 71 can.
- **Another 3,765 lists are not reached through plain objects:** 3,111 sit in another list, 564 in a combined schema such as `anyOf`,
  83 in an object that gives no type, and 7 in a map. Of those in another list, 1,670 hold plain values and 763 hold rows with a
  number or listed text.

## Which mistakes the check notices

The bugs that [`planted-bugs.mjs`](../../scripts/planted-bugs.mjs) lists under the eight decisions about lists were planted one at a
time. So were four more: the last row is left out, the rows are reversed, the first of several matches is taken, and rows in a
combined schema are read. Large replies were left out to save time.

- **11 of the 42 gave a wrong result.** Among them are a value from another row, columns from two lists, a key from another list, a
  tie that is ignored, a missing last row and reversed rows.
- **Three only changed the counts:** a list that ties with a single value, a key that is looked for in every list, and a `$ref` that is
  skipped.
- **28 went unnoticed.** They need an ID, a removal notice, a wrong proposal, a faulty reply or a shape that these documents or the
  check don't have. `test-integrity` requires the tests to catch each of them.

## Limits

- **The labels are ours,** so the ties say how definitions are shared, not how a publisher would label them.
- **149 of Stripe's 273 GET replies are left out,** because they are too large once every `$ref` is filled in.
- **This is exposed regression evidence** about four well-known APIs. It is not an independent evaluation, and not a sample.

## Feeds

- [Read a whole list by the columns the caller names](../decisions/2026-12-26-read-a-whole-list-by-its-columns.md)
- [Refuse a series if a reference could hide another match](../decisions/2026-12-26-refuse-a-series-that-a-reference-could-hide.md)
