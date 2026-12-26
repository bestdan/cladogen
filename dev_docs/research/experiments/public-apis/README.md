# Public API documents

Runs the current library on the OpenAPI documents of GitHub, Stripe, Twilio and DigitalOcean. It looks for crashes and wrong
values, and records what stops each number from being read. [Verification](../../../verification.md#check-real-documents) says
when to run it and what to do about the result.

```sh
node dev_docs/research/experiments/public-apis/run.mjs
```

It takes under a minute. The first run downloads 25 MB into `.cache`, which is ignored. It never calls a live API.

## How it knows the right answer

The documents have almost no labels and no units that Cladogen reads, so `read.mjs` adds both to a copy, in two passes:

- **definition:** every definition of a number gets its own label. A tie then means that one definition is used in several places.
- **name:** each number is labelled with its published `title`, or else its field name. Fields called `id` or `limit` then compete.

It finds where each label sits without using the library, and puts a different number in each one that is inside a plain object. A read is right only if
the label sits in one place outside lists, and the value is the one put there. A refusal is always safe, so it is only counted.

## Files

| File             | Contents                                                                               |
| ---------------- | -------------------------------------------------------------------------------------- |
| `run.mjs`        | Fetches the documents, compiles `src`, runs `read.mjs` on each and compares the counts |
| `read.mjs`       | Labels one document, reads every number in it and prints what happened                 |
| `documents.json` | The address or file, SHA-256 and licence of each document                              |
| `expected.json`  | The counts from the last accepted run. Written by `--update`                           |
| `digitalocean/`  | A copy of DigitalOcean's document, with its licence                                    |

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
