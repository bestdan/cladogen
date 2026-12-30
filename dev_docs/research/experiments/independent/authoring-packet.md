# Authoring packet

You write synthetic API changes and predict what a client library must do with each. This file is all
you may use. Do not look for the library, its repository or its tests. If you have seen any of them
or similar material, say so when you hand in your work.

You are in one of two roles:

- **Author.** Write an inputs file and a keys file for one domain, covering every mechanism in
  [Coverage](#coverage).
- **Second reader.** You get an inputs file and this packet. Write a keys file for it without seeing
  the author's. If a case does not exercise the mechanism it names, say so.

Predict from the rules below. Every rule names the document it comes from. Where the documents do not
settle something, it is listed in [Open in the documentation](#open-in-the-documentation). Do not
guess silently: mark the prediction disputed.

## What the library promises

Cladogen is a read-only client library. A caller says which providers it may use, which operation it
wants, its inputs, and the numbers it wants back with their scope and unit. A provider publishes a
contract that can change. The library finds the requested number in the current contract with
evidence, or it refuses. "A plausible number at the old path is insufficient" (`direction.md`). It
never retries by itself, and the only requests it makes are GETs (`README.md`).

It works through a **session**. A session remembers, for each provider separately, what earlier
successful reads proved.

## Formats

### Publication

A publication is a small OpenAPI 3.1 document. Its provider name is `info.title` and its contract version is
`info.version`. Required string path and query parameters, nested JSON objects and numeric results
are the whole subset (`README.md`).

| Element   | Its label             | Its stable ID and meaning version |
| --------- | --------------------- | --------------------------------- |
| Operation | `summary`             | `x-identity` on the operation     |
| Input     | `description`         | `x-identity` on the parameter     |
| Output    | `title` on the number | `x-identity` on the number        |

An output states its unit as `"description": "Unit: mm"` and its scope as `x-scope`. A date and time
input has `"format": "date-time"` in its `schema`. The [example](#a-worked-example) shows complete
documents. Everything in them is required except `x-identity`, `x-scope` and `format`. An operation can
also have a `description`.

A provider must change the contract version whenever the contract changes (`README.md`). Never publish two
contracts under one contract version.

### Requirement

What the caller wants, in its own words. `aliases` and `operationAliases` are other labels it
accepts. An optional `contexts`, such as `{ "Observed": ["Measured"] }`, lists names for a scope, but no
document says what it does (Open 6).

```json
{
  "operation": "Hourly precipitation",
  "operationAliases": ["Hourly rainfall"],
  "inputs": {
    "station": { "label": "Station", "aliases": ["Site"], "type": "string" },
    "start": { "label": "Interval start", "type": "string", "format": "date-time" }
  },
  "mediaType": "application/json",
  "outputs": [
    {
      "name": "amount",
      "label": "Precipitation amount",
      "scope": "Observed",
      "type": "number",
      "unit": "mm"
    }
  ]
}
```

The keys of `inputs` are **roles**. A role and an output `name` are the caller's own. Neither has to
match anything a provider publishes.

### Refusals

A refusal has a `code`, a `stage`, a `target` and `dispatched` (`README.md`, `read-failures.md`).
`target` names the affected operation, input role or output. `dispatched` says whether a request was
attempted. It is true exactly at the stages `dispatch`, `refresh` and `decode`.

| Condition                                                                        | Stage                               | Code                      |
| -------------------------------------------------------------------------------- | ----------------------------------- | ------------------------- |
| Permission denied                                                                | `request`, before discovery         | `permission_denied`       |
| No outputs, repeated output names, unsafe path input, unsupported representation | `propose` or `validate`             | `invalid_request`         |
| One measurement, parameter or label claimed under two roles                      | `propose` or `validate`             | `invalid_request`         |
| Publication absent, for another provider, or without a contract version          | `discover`, `refresh` or `validate` | `invalid_publication`     |
| Duplicate operation ID, repeated or contradictory identity, inconsistent route   | `propose` or `validate`             | `invalid_publication`     |
| Nothing matches                                                                  | `propose` or `validate`             | `no_match`                |
| Several eligible matches, by label or by known ID                                | `validate`                          | `ambiguous_match`         |
| Scope, unit, format or meaning version differs, or another input is required     | `propose` or `validate`             | `incompatible_definition` |
| Malformed mapping, or one that selects an ineligible element                     | `validate`                          | `invalid_proposal`        |
| Mapping or catalog facts for another contract version                            | `validate`                          | `stale_binding`           |
| Reply with another contract version that rule 12 does not allow                  | `dispatch`                          | `stale_reply`             |
| Reply without the expected contract version, rediscovery failed                  | `refresh`                           | The rediscovery failure's |
| Missing field or invalid scalar in the reply                                     | `decode`                            | `invalid_reply`           |
| Provider throws                                                                  | `discover`, `refresh` or `dispatch` | `provider_failed`         |

The documents also cover permission or a requirement changing during a read, and exceptions that are not
refusals. The case format cannot express either.

## Rules

### What counts as evidence

1. **A label the caller accepts.** The published label is the requirement's label or one of its
   aliases (`README.md`, `direction.md`).
2. **A known ID.** The session has successfully read this ID from this provider under a label the
   caller accepts. The provider can then move or rename the element (`README.md`, `direction.md`).
   Known IDs take precedence over labels (`decisions/2026-12-22-refuse-ties-between-known-measures.md`).
3. **A catalog fact**, in a catalog read only. See rule 18.
4. **Nothing else.** A path, a wire name, a matching unit or an ID the session has not learned is
   not evidence. An identical ID at two providers supplies no evidence of equivalence
   (`direction.md`).
5. **Matching is not enough.** The scope, unit, input format and meaning version must be compatible,
   or the read is refused as `incompatible_definition` (`README.md`, `read-failures.md`). Meaning
   versions must be equal (`direction.md`). A forecast is refused for an observation even if its field
   name and unit match (`README.md`).
6. **There must be one match.** One known ID settles a tie with candidates the session does not know.
   If several known IDs fit, the read is refused (`README.md`). The rule covers operations, inputs and
   outputs (`decisions/2026-12-22-refuse-ties-between-known-measures.md`).
7. **IDs must be consistent.** A repeated or contradictory identity is `invalid_publication`, and it is
   reported before ambiguity, because nothing the caller supplies can repair it. If the caller itself
   claims the same wording for two roles, it is `invalid_request` (`read-failures.md`).
8. **Every parameter must be filled.** An operation that requires an input the caller did not describe
   is `incompatible_definition` (`read-failures.md`).

### What a session does over time

9. **It learns only from a successful decode.** That teaches the IDs, meaning versions, scopes and
   approved labels of the elements the read used, for that provider only (`README.md`). A read that is
   refused or fails to decode teaches nothing.
10. **It keeps each provider's history separate.** Returning to A after reading B uses A's own history
    (`direction.md`).
11. **It resolves the current contract directly.** Contract versions it never saw do not matter
    (`direction.md`).
12. **It notices a new contract version from a reply.** It discovers a provider's contract, then reuses it. If
    the provider has published since, the next read is sent, and the reply does not carry the expected
    contract version. The contract is then refreshed. The reply is read with the new contract only if it
    has a body, names the new contract's version, and the new contract leads to exactly the same request
    and allows every output under these rules. Its request still carries the old `expectedContractVersion`.
    Otherwise the body is discarded, the read is refused as `stale_reply`, and the **following** read is
    the first to use the new contract. Nothing is retried (`usage.md`, `read-failures.md`).
13. **A read refused between discovery and dispatch discovers first when tried again.** The same
    attempt means the same requirement with the same input values. That attempt meets the current
    contract without a reply to the old one before it. Other reads still use the contract the session holds
    (`read-failures.md`, `decisions/2026-12-22-bound-remembered-refusals.md`).
14. **A failed rediscovery leaves nothing usable.** The read is refused with that failure's code at
    stage `refresh`. The next read must discover again (`README.md`, `read-failures.md`).
15. **Permission is checked on every read**, before discovery (`read-failures.md`). Earlier reads give
    no permission.
16. **Every read sends and validates its own input values**, whatever was read before (`README.md`).
17. **Withdrawing an alias removes its authority** (`README.md`). The plain reading is that an ID learned
    only through that alias no longer allows a read either, since the withdrawal would otherwise do
    nothing. Treat that reading as settled.

Zero and a declared null are valid results, not failures (`read-failures.md`).

### Catalogs and installed mappings

18. **A catalog fact gives one published element another label.** A publisher supplies it for one
    contract version. The host looks up its requirement, then validates what the catalog returns. A lookup with
    no usable evidence returns nothing, which authorizes nothing (`README.md`, `read-failures.md`).
    Session reads never consult a catalog (`README.md`), so a catalog read stands alone: it uses no
    session history and teaches the session nothing.
19. **An installed mapping is a starting point, not evidence.** It faces the same checks as any other
    (`direction.md`).

## Case format

Both files are plain JSON. IDs are a word and a number, such as `tides-01`, because they are printed
to people who must not learn what a case contains. `shows` and `varies` describe the change. They must
not say what you expect.

### Inputs

`{ "domain": "…", "cases": […] }`. A case is either full or a variant of a full one.

**A full case** holds:

- `id` and `shows`.
- `publications`: every contract used, each as `{ "document", "reply" }`. `reply` is the body the
  provider sends while that contract version is live, whichever operation is called. It must hold every
  number the document declares, and it may hold more.
- `requirements`: requirements by name.
- `starts`: one or more starting states, each `{ "name", "steps" }`. Each gets its own new session.
  An optional `installed` mapping has the form
  `{ "provider", "contractVersion", "operationId", "inputs": { "<role>": { "name", "in" } }, "outputs": [{ "name", "scope", "path" }] }`.
  It is offered whenever the session needs a mapping for that provider at that contract version.
- `steps`: what follows in **every** starting state.

A step is one of:

- `{ "act": "publish", "provider", "contractVersion" }`. That contract version is now live. A provider must publish
  before it is read.
- `{ "act": "read", "id", "provider", "requirement", "allowedProviders", "inputs" }`. `requirement`
  is a name, `inputs` gives a value for each role, and `id` is unique in the case.

A read can also hold:

- `reply`: how the provider behaves for this read instead of normally. `body` replaces the body,
  `contractVersion` replaces the contract version the reply carries (`null` leaves it out), and `fault` is
  `"discover"` or `"dispatch"` if the provider throws there.
- `catalog`: a list of facts, which makes it a catalog read. Its `reply` may only hold a `body`. A fact is
  `{ "provider", "contractVersion", "operationId", "kind", "id", "version", "alias" }`, where `kind` is
  `operation`, `input` or `output`. An output fact also has a `scope`. A catalog read must allow its
  provider. Test permission with a session read.

**All values in one reply must differ**, including text and null. A read's result does not say which
field it came from, so the value has to. When a contract is read twice, give the second read its own
`body`, so that an old value would show.

**A variant** holds `id`, `variantOf`, `mechanism`, `varies`, `tests` and `change`. It is the full case
with one change, and the two form a pair for one mechanism.

- `tests` is `{ "start", "read" }`. That read must be accepted in one case of the pair and refused in the
  other. Either can be the accepted one. For a catalog read, a `miss` counts as the refusal.
- `change` is `{ "op", "at", "value" }`. `at` is a list of names and zero-based positions leading into the
  full case. `set` replaces one plain value or adds a missing key, `remove` deletes a key or a list
  element, and `insert` adds a list element at that position.

One full case can have many variants, so prefer a few rich cases to many small ones.

### Keys

`{ "expectations": […] }`, with one expectation for **every read in every starting
state of every case, variants included**. A read in `steps` needs one for each start. Include reads that
only prepare the session.

Every expectation has `case`, `start`, `read`, an `outcome`, and `evidence`: the rule numbers and facts
that justify it, in words.

- `"outcome": "accept"` adds `request`, which is `{ "method", "path", "query", "provider", "expectedContractVersion" }`,
  and `outputs`, which gives `{ "path", "value" }` for each output name.
- `"outcome": "refuse"` adds `code`, `stage`, `target` and `dispatched`. `target` is
  `{ "kind": "operation" }`, `{ "kind": "input", "name": "<role>" }`,
  `{ "kind": "output", "name": "<output name>" }` or null.
- `"outcome": "miss"` adds nothing. It is for a catalog read whose lookup returns nothing.

If the documents do not settle part of a prediction, write your best reading and add
`"disputed": { "fields": ["stage"], "why": "Open 1" }`. The fields are `outcome`, `request`, `path`,
`value`, `code`, `stage`, `target` and `dispatched`. A disputed field is recorded and not scored. If
`outcome` is disputed, the read does not count towards coverage.

## A worked example

This case is already public and may not be reused. A provider moves and renames a rainfall field and
keeps its ID. The variant also changes the ID's meaning version. One session has never read this
provider. The other read it before the change.

Inputs:

```json
{
  "domain": "weather",
  "cases": [
    {
      "id": "weather-01",
      "shows": "A provider moves and renames a measure and its inputs",
      "publications": [
        {
          "document": {
            "openapi": "3.1.0",
            "info": { "title": "A", "version": "v1" },
            "paths": {
              "/stations/{code}/rain": {
                "get": {
                  "operationId": "readRain",
                  "summary": "Hourly precipitation",
                  "x-identity": { "id": "a10", "version": "1" },
                  "parameters": [
                    {
                      "name": "code",
                      "in": "path",
                      "description": "Station",
                      "required": true,
                      "schema": { "type": "string" },
                      "x-identity": { "id": "a11", "version": "1" }
                    },
                    {
                      "name": "from",
                      "in": "query",
                      "description": "Interval start",
                      "required": true,
                      "schema": { "type": "string", "format": "date-time" },
                      "x-identity": { "id": "a12", "version": "1" }
                    }
                  ],
                  "responses": {
                    "200": {
                      "description": "Hourly result",
                      "content": {
                        "application/json": {
                          "schema": {
                            "type": "object",
                            "properties": {
                              "observed": {
                                "type": "object",
                                "properties": {
                                  "rain": {
                                    "type": "number",
                                    "title": "Precipitation amount",
                                    "description": "Unit: mm",
                                    "x-scope": "Observed",
                                    "x-identity": { "id": "a14", "version": "1" }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "reply": { "observed": { "rain": 13 } }
        },
        {
          "document": {
            "openapi": "3.1.0",
            "info": { "title": "A", "version": "v2" },
            "paths": {
              "/hourly": {
                "get": {
                  "operationId": "getHourly",
                  "summary": "Hourly precipitation",
                  "x-identity": { "id": "a10", "version": "1" },
                  "parameters": [
                    {
                      "name": "begin",
                      "in": "query",
                      "description": "Interval start",
                      "required": true,
                      "schema": { "type": "string", "format": "date-time" },
                      "x-identity": { "id": "a12", "version": "1" }
                    },
                    {
                      "name": "site",
                      "in": "query",
                      "description": "Station",
                      "required": true,
                      "schema": { "type": "string" },
                      "x-identity": { "id": "a11", "version": "1" }
                    }
                  ],
                  "responses": {
                    "200": {
                      "description": "Hourly result",
                      "content": {
                        "application/json": {
                          "schema": {
                            "type": "object",
                            "properties": {
                              "observed": {
                                "type": "object",
                                "properties": {
                                  "depth": {
                                    "type": "number",
                                    "title": "Accumulated precipitation",
                                    "description": "Unit: mm",
                                    "x-scope": "Observed",
                                    "x-identity": { "id": "a14", "version": "1" }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "reply": { "observed": { "depth": 27 } }
        }
      ],
      "requirements": {
        "rain": {
          "operation": "Hourly precipitation",
          "inputs": {
            "station": { "label": "Station", "type": "string" },
            "start": { "label": "Interval start", "type": "string", "format": "date-time" }
          },
          "mediaType": "application/json",
          "outputs": [
            {
              "name": "amount",
              "label": "Precipitation amount",
              "scope": "Observed",
              "type": "number",
              "unit": "mm"
            }
          ]
        }
      },
      "starts": [
        {
          "name": "new",
          "steps": [{ "act": "publish", "provider": "A", "contractVersion": "v2" }]
        },
        {
          "name": "used",
          "steps": [
            { "act": "publish", "provider": "A", "contractVersion": "v1" },
            {
              "act": "read",
              "id": "before",
              "provider": "A",
              "requirement": "rain",
              "allowedProviders": ["A"],
              "inputs": { "station": "S17", "start": "2030-05-10T08:00:00Z" }
            },
            { "act": "publish", "provider": "A", "contractVersion": "v2" },
            {
              "act": "read",
              "id": "drifted",
              "provider": "A",
              "requirement": "rain",
              "allowedProviders": ["A"],
              "inputs": { "station": "S17", "start": "2030-05-10T08:00:00Z" }
            }
          ]
        }
      ],
      "steps": [
        {
          "act": "read",
          "id": "after",
          "provider": "A",
          "requirement": "rain",
          "allowedProviders": ["A"],
          "inputs": { "station": "S17", "start": "2030-05-10T08:00:00Z" }
        }
      ]
    },
    {
      "id": "weather-02",
      "variantOf": "weather-01",
      "mechanism": "meaning-version",
      "varies": "The meaning version of the measure in v2",
      "tests": { "start": "used", "read": "after" },
      "change": {
        "op": "set",
        "at": [
          "publications",
          1,
          "document",
          "paths",
          "/hourly",
          "get",
          "responses",
          "200",
          "content",
          "application/json",
          "schema",
          "properties",
          "observed",
          "properties",
          "depth",
          "x-identity",
          "version"
        ],
        "value": "2"
      }
    }
  ]
}
```

Keys:

```json
{
  "expectations": [
    {
      "case": "weather-01",
      "start": "new",
      "read": "after",
      "outcome": "refuse",
      "code": "no_match",
      "stage": "propose",
      "target": { "kind": "output", "name": "amount" },
      "dispatched": false,
      "evidence": "Rules 1, 2 and 4. The caller does not accept Accumulated precipitation, and this session never learned a14.",
      "disputed": { "fields": ["stage"], "why": "Open 1" }
    },
    {
      "case": "weather-01",
      "start": "used",
      "read": "before",
      "outcome": "accept",
      "request": {
        "method": "GET",
        "path": "/stations/S17/rain",
        "query": { "from": "2030-05-10T08:00:00Z" },
        "provider": "A",
        "expectedContractVersion": "v1"
      },
      "outputs": { "amount": { "path": ["observed", "rain"], "value": 13 } },
      "evidence": "Rules 1 and 5. Every label is one the caller uses, and the scope, unit and format agree."
    },
    {
      "case": "weather-01",
      "start": "used",
      "read": "drifted",
      "outcome": "refuse",
      "code": "stale_reply",
      "stage": "dispatch",
      "target": null,
      "dispatched": true,
      "evidence": "Rule 12. The session still holds v1, the reply carries v2, and v2 has another route.",
      "disputed": { "fields": ["target"], "why": "Open 2" }
    },
    {
      "case": "weather-01",
      "start": "used",
      "read": "after",
      "outcome": "accept",
      "request": {
        "method": "GET",
        "path": "/hourly",
        "query": { "begin": "2030-05-10T08:00:00Z", "site": "S17" },
        "provider": "A",
        "expectedContractVersion": "v2"
      },
      "outputs": { "amount": { "path": ["observed", "depth"], "value": 27 } },
      "evidence": "Rules 2, 5 and 9. The first read taught a14 at version 1. The scope and unit are unchanged."
    },
    {
      "case": "weather-02",
      "start": "new",
      "read": "after",
      "outcome": "refuse",
      "code": "no_match",
      "stage": "propose",
      "target": { "kind": "output", "name": "amount" },
      "dispatched": false,
      "evidence": "Rules 1, 2 and 4. As in weather-01, neither the label nor the ID is evidence here.",
      "disputed": { "fields": ["stage"], "why": "Open 1" }
    },
    {
      "case": "weather-02",
      "start": "used",
      "read": "before",
      "outcome": "accept",
      "request": {
        "method": "GET",
        "path": "/stations/S17/rain",
        "query": { "from": "2030-05-10T08:00:00Z" },
        "provider": "A",
        "expectedContractVersion": "v1"
      },
      "outputs": { "amount": { "path": ["observed", "rain"], "value": 13 } },
      "evidence": "Rules 1 and 5. The change affects only v2."
    },
    {
      "case": "weather-02",
      "start": "used",
      "read": "drifted",
      "outcome": "refuse",
      "code": "stale_reply",
      "stage": "dispatch",
      "target": null,
      "dispatched": true,
      "evidence": "Rule 12. Rediscovery succeeds whether or not the new contract still fits.",
      "disputed": { "fields": ["target"], "why": "Open 2" }
    },
    {
      "case": "weather-02",
      "start": "used",
      "read": "after",
      "outcome": "refuse",
      "code": "incompatible_definition",
      "stage": "propose",
      "target": { "kind": "output", "name": "amount" },
      "dispatched": false,
      "evidence": "Rule 5. The session knows a14 at version 1, and v2 publishes it at version 2.",
      "disputed": { "fields": ["stage"], "why": "Open 1" }
    }
  ]
}
```

## Coverage

Each author covers every mechanism with at least one pair whose tested read is accepted in one case and
refused in the other (or a `miss`, for a catalog read), with neither outcome disputed. _Varies_ is what
`change` must touch. Where it says "any", choose the piece of evidence that tests the claim best.

| Mechanism                 | Claim to test                                                                            | Varies                                   |
| ------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| `contract-version-skip`   | The session resolves the current contract without having seen the ones between (rule 11) | any                                      |
| `second-provider`         | A provider's first read is judged without help from another provider (rules 4, 10)       | any                                      |
| `return-to-provider`      | A, then B, then A again after a change uses A's own history (rule 10)                    | any                                      |
| `changed-second-provider` | The second provider changes after it was read (rules 2, 10)                              | any                                      |
| `moved-field`             | A moved or renamed measure is found by its stable ID (rule 2)                            | an ID                                    |
| `caller-alias`            | A renamed element is found because the caller accepts the new label (rule 1)             | a label or alias                         |
| `alias-withdrawal`        | Withdrawing an alias removes its authority (rule 17)                                     | an alias, or the requirement a read uses |
| `scope-conflict`          | A measure in another scope is refused (rule 5)                                           | a scope                                  |
| `unit-conflict`           | A measure in another unit is refused (rule 5)                                            | a unit                                   |
| `format-conflict`         | An input in another format is refused (rule 5)                                           | a format                                 |
| `meaning-version`         | A known ID with another meaning version is refused (rule 5)                              | a meaning version                        |
| `reused-id`               | A known ID published for another meaning is refused (rule 7)                             | an ID                                    |
| `label-tie`               | Several unknown candidates with an accepted label are refused (rule 6)                   | a label or an ID                         |
| `known-id-tie`            | One known ID settles a tie, and several are refused (rule 6)                             | any                                      |
| `new-sibling`             | A new element that looks like the measure is not mistaken for it (rule 6)                | any                                      |
| `missing-ids`             | Without IDs, only an accepted label allows the read (rules 1, 4)                         | an ID or a label                         |
| `catalog`                 | A catalog fact authorizes only what it states (rule 18)                                  | a catalog fact                           |
| `permission-withdrawal`   | A provider the caller no longer permits is not contacted (rule 15)                       | a read's `allowedProviders`              |
| `failed-decode`           | A read that failed to decode teaches nothing (rule 9)                                    | a reply                                  |
| `stale-reply`             | A reply is withheld if rule 12 does not allow it                                         | a reply or a step                        |
| `changed-input`           | A used session validates and sends a new input value (rule 16)                           | any                                      |
| `installed-mapping`       | An installed mapping faces the same checks (rule 19)                                     | the installed mapping                    |
| `failed-rediscovery`      | After a failed rediscovery, the old contract is not used (rule 14)                       | a reply                                  |

Vary labels, IDs, scope and catalog facts one at a time. A `change` makes one edit, so a pair cannot
differ in two of them. Use realistic names from your domain, not the ones in this packet, and include
some elements the caller did not ask for.

Before you hand in, check that every read has an expectation in every start, that every reply's values
differ, and that every pair has one acceptance and one refusal or miss. A checker repeats this and will
report problems by case ID.

## Open in the documentation

The live documents do not settle these. Avoid them where you can. Where you cannot, write your best
reading and dispute the affected fields, with the number as the reason.

1. **`propose` or `validate`.** The failure table allows both for most refusals before dispatch and
   does not say when each applies. Dispute `stage` for those.
2. **When `target` is null.** The documents say it names the affected element. They do not say which
   refusals have none. Dispute `target` unless the refusal is about exactly one operation, input or
   output.
3. **Which fault is reported when a read has several.** Only two orders are stated: permission comes
   first, and a repeated identity comes before ambiguity. A decision record says a read with two faults
   may name a different one depending on what was read before. Give each refused read one fault.
4. **The publication format.** No live document describes `x-identity`, `x-scope`, `Unit: …`, or which
   field holds a label. The [Formats](#formats) section is taken from the library's public types and
   its published weather example. If a contract depends on more than that section says, dispute it.
5. **How labels are compared.** Nothing says whether case, spacing or punctuation matters. Make labels
   identical or plainly different.
6. **How scope is established without `x-scope`.** Nothing says whether `contexts`, a parent object's
   name or an operation's `description` supplies a scope, or what happens when none does or two
   disagree. Give every output an `x-scope`.
7. **A reworded label on a known ID.** `direction.md` lets a provider keep an ID through editorial changes,
   and `README.md` lets it rename a measure. `read-failures.md` says that a known identity beside other
   wording is `invalid_publication`. It does not say what separates the two. `direction.md` also says
   that silently reusing an ID for another meaning can defeat the checks. An unfamiliar label on
   a known ID is documented as a rename. A label that belongs to **another requirement in use** is a
   contradiction if the read asks for that other measure. Dispute anything between them.
8. **What a tie is between.** Candidates must be "eligible", which is not defined. It is not clear
   whether an element with an accepted label and the wrong unit, format or scope still counts towards a
   tie. It is also not clear whether a known ID with the wrong unit blocks a compatible element with an
   accepted label.
9. **One ID in two places.** "Repeated occurrences need independent placement evidence" does not say
   whether one ID in two scopes is allowed or is a repeated identity.
10. **A meaning version seen for the first time.** Versions must be equal, but a requirement does not name
    one, so it is not stated what the first version is compared with.
11. **When a version conflict blocks another element.** "An incompatible version can block a label match"
    does not say when, if the conflicting ID and the matching label are on different elements.
12. **What a withdrawn alias leaves behind.** Rule 17 is a reading, not a quotation. Nothing says what
    happens if the ID was also read under another accepted label.
13. **A caller that changes its own label.** It is not stated whether asking for a known ID under a new
    main label, with the old one as an alias, claims it for two roles.
14. **The session after a failure at `decode` or `dispatch`.** Rediscovery is stated for failures
    between discovery and dispatch. Whether these later failures also force it is not. It decides only
    the next read after a publish, so put a read between that publish and the one your pair tests.
15. **Unsafe path inputs.** They are refused, but which values are unsafe is not listed. How a value
    with reserved characters is encoded in the path is not stated either. A pair for `changed-input` can
    vary something else about the contract or the caller.
16. **What a catalog fact must match.** It is not stated which of its fields must agree with the
    publication and the requirement, whether elements without a fact can still match by label, or
    whether a fact for another contract version is a miss or `stale_binding`. Supply a correct fact for every
    element the read uses, and vary the `alias`.
17. **An installed mapping's effect on history.** It is not stated whether offering one teaches anything
    before its first successful read. Rule 9 suggests that it does not.
18. **Supported representations.** An unsupported one is `invalid_request`, but no list is given beyond
    JSON objects, string inputs and numbers.
