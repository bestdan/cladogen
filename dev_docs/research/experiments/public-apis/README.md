# Public API documents

Runs the current library on the OpenAPI documents of GitHub, Stripe, Twilio and DigitalOcean. It looks for crashes and wrong
values or rows, and records what stops each number and list from being read. [Verification](../../../verification.md#check-real-documents) says
when to run it and what to do about the result.

```sh
node dev_docs/research/experiments/public-apis/run.mjs
```

It takes about half a minute, or longer if the computer is busy. The first run downloads 25 MB into `.cache`, which is ignored.
It never calls a live API.

## How it knows the right answer

The documents have almost no labels and no units that Cladogen reads, so the check adds both to a copy, in two passes. For lists,
text that lists its values is labelled too, because it can be a column.

- **definition:** every definition of a field gets its own label. A field that is only a `$ref` shares the label of what it
  names. A tie then means that one definition is used in several places.
- **name:** each field is labelled with its published `title`, or else its field name. Fields called `id` or `limit` then compete.

It finds where each label sits without using the library, and puts a different number in each place. A refusal is always safe, so it
is only counted.

- **A single value** is right only if the label sits in one place outside lists, and the value is the one put there. A list never
  changes the answer.
- **A list** gets three rows, and is asked for with all its columns.
  The rows are right only if each column's label sits in one place among the lists of the reply, all in one list, and every cell is
  the one put there. The key's label may also be in other lists. After a tie, the list is asked for again, once with the parent's
  name as the scope and once without the tied columns. Columns of two lists are asked for together, and must be refused.

## What reading lists leaves out

- **The name pass uses `readReply` alone.** The definition pass also uses `checkOutputs` and `read`, which calls `propose` and
  `validate`, and fails if any of them disagrees. They find a list with the same code, and take most of the time.
- **A `read` finds the operation by a summary that the check adds,** and the operation has no inputs. The real inputs are not used.
- **Replies are always good ones.** Null, an empty list, a repeated key and a bad row are left to `tests/series.test.ts`, and so
  are IDs, removal notices and wrong proposals.
- **Words repeat,** so a mistake between two rows or lists that hold only the same words could pass.

## Files

| File                  | Contents                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `run.mjs`             | Fetches the documents, compiles `src`, runs the two readers and compares the counts                                       |
| `read.mjs`            | Reads every number in one document as a single value and prints what happened                                             |
| `lists.mjs`           | Does the same for every list, in one pass                                                                                 |
| `describe.mjs`        | Lists every reply with `describeReply`, and prints the counts, the largest and its time. Run `run.mjs` first              |
| `describe-inputs.mjs` | Lists DigitalOcean operation inputs and prints the largest request inventory and its time. Compile with `pnpm test` first |
| `prepare.mjs`         | Adds the labels, and copies in what each `$ref` names                                                                     |
| `documents.json`      | The address or file, SHA-256 and licence of each document                                                                 |
| `expected.json`       | The counts from the last accepted run. Those for lists start with `lists:`. Written by `--update`                         |
| `digitalocean/`       | A copy of DigitalOcean's document, with its licence                                                                       |

## Use a newer document

1. Change the address to one at a fixed commit, and update the SHA-256.
2. Run with `--update`, and explain the new counts in the pull request.

Do this in a pull request that leaves `src` alone, so that the two causes stay apart. To add an API, add it to
`documents.json` with its licence, and say which question needs it.

## DigitalOcean's document

DigitalOcean publishes it under the Apache License 2.0, a copy of which is in [`digitalocean/LICENSE`](digitalocean/LICENSE).
**It has been changed:** it was converted from YAML to JSON and compressed. It was downloaded on December 25, 2026, from
`https://api-engineering.nyc3.cdn.digitaloceanspaces.com/spec-ci/DigitalOcean-public.v2.yaml`, when that file had the SHA-256
`98d4ca4258f71c2e961d02f835756e437f4e7f6fe22e92c1b00a982a057eac7a`. The one in `documents.json` is that of the JSON.
