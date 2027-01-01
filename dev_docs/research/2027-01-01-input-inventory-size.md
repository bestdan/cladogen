---
created: 2027-01-01
question: "How large is the biggest request inventory in the pinned DigitalOcean OpenAPI document?"
feeds: ../decisions/2027-01-01-describe-inputs-separately.md
---

# Inventory size for a pinned public request

## Method

The [public API fixture](experiments/public-apis/README.md#digitaloceans-document) contains
the pinned, Apache-2.0 DigitalOcean OpenAPI document. The script verifies the fixture hash,
lists the inputs of every operation by ID and measures each call from operation lookup to result.
It chooses the request with the most entries among operations that publish a body and return an
inventory. The timing is one elapsed measurement with Node.js 24.5.0.

```sh
pnpm test
node dev_docs/research/experiments/public-apis/describe-inputs.mjs
```

## Findings

The document has 1,015 operations, of which 350 declare a request body. The inventory returned
for 1,007 operations, including 342 of the operations with bodies. Of the inventories, 864
were complete. Eight required bodies without JSON content were refused.

| Largest request | Route           | Entries | Complete |   Time |
| --------------- | --------------- | ------: | -------- | -----: |
| `apps_update`   | `/v2/apps/{id}` |     126 | no       | 0.8 ms |

The script prints every entry of that request. The time describes a single call on this fixture. It gives
no estimate for other publishers, a phone or requests that exceed the walk limit.

### Wide shared definitions

One object of 9,999 fields, each a reference to the same object of 10,000 fields, reaches the walk limit. Listing it
as a request took 16 s before the walk kept the fields of a shared definition, and 0.04 s after. As a reply it took 2 s
before this change and 0.03 s after. These are single runs on a desktop.
