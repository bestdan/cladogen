# Why Cladogen exists, and how it works

**An AI agent with an MCP server can cope when an API changes, because a model reads the new description and works out what to do.
Cladogen is an experiment in giving an ordinary app some of that ability with no model in the loop.** It uses the evidence in an API's
own contract. If the evidence is enough, the app keeps reading the same value. If it isn't, the read is refused, and never guessed.

This page is for someone who knows APIs and is new to the project. It covers the [reason for it](#the-gap), the
[idea](#the-idea), an [example](#one-change-from-start-to-finish), the [design](#how-a-read-works), and
[what isn't solved](#what-is-not-solved).

## The gap

An [MCP](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) client asks the server what it offers at run time.
`tools/list` returns each tool with a description, an input schema and, optionally, an output schema. If the server renames an
argument or adds a tool, nobody ships a new client. The model reads the new list and carries on.

A weather app, a dashboard or a scheduled job can't do that. Its developer read the documentation once and wrote down the answer:

```ts
const rain = (await get(`/stations/${id}/rain`, { from, until })).observed.rain;
```

When the provider moves that field, every installed copy breaks until someone edits the code and each user updates.

**Using MCP from that app would not fix it.** MCP makes discovery standard, but the model does the adapting. MCP tools are designed
to be "model-controlled". Without a model, the app would hard-code a tool name, its arguments and a path into
`structuredContent`, which is the same brittle line of code. An output schema says that a reply now has a number called `depth`. It
doesn't say that `depth` is what used to be `rain`.

Putting a model in the app does close the gap, but each read then takes longer, costs money and can give a different answer next time.
For a number on a screen, the worst result is a plausible wrong one.

| When the API changes                            | Hard-coded client       | Agent with MCP       | Cladogen                                    |
| ----------------------------------------------- | ----------------------- | -------------------- | ------------------------------------------- |
| Who works out what to do                        | A developer             | A model, at run time | Fixed rules, once until the next change     |
| Same contract and history, same choice of field | Yes                     | Not guaranteed       | Yes                                         |
| If the evidence is unclear                      | Breaks, or reads on     | May guess            | Refuses, and says why                       |
| What the publisher must do                      | Keep old versions alive | Describe its tools   | [State what each value means](#the-price)   |
| Finds and offers new things                     | No                      | Yes                  | [For known operations](#what-is-not-solved) |

## The idea

**The app says what it wants, not where it is.** This is a _requirement_:

```ts
{
  operation: 'Hourly precipitation',
  inputs: { station: { label: 'Station', type: 'string', value: 'S17' } /* and the start and end of the hour */ },
  outputs: [{ name: 'amount', label: 'Precipitation amount', scope: 'Observed', type: 'number', unit: 'mm' }],
  // …
}
```

It has no URL, parameter name or JSON path. The publisher's OpenAPI document supplies those, along with what each field means:

```json
"rain": {
  "type": "number",
  "title": "Precipitation amount",
  "description": "Unit: mm",
  "x-scope": "Observed",
  "x-identity": { "id": "a14", "version": "1" }
}
```

Cladogen joins the two into a _binding_: this operation, these parameters, this path in the reply. The app never contains the binding, so
the publisher can change what is in it without breaking the app.

| Evidence                   | What it does                                                                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Label,** such as `title` | Finds the field, by exact wording apart from case and spacing. The app can list wordings it accepts, and the publisher can list earlier labels. There is no fuzzy matching |
| **Unit, type and scope**   | Must all match, however the field was found. A scope is a fixed condition, such as `Observed`                                                                              |
| **ID,** in `x-identity`    | Optional. Once a session has read a field, its ID finds the field again under a new label                                                                                  |
| **Meaning version**        | Goes with the ID. If the publisher changes it, the meaning changed, and the read is refused                                                                                |
| **Contract version**       | Every reply must name the version it was made from. Cladogen reads it only with that version of the contract                                                               |

## One change, from start to finish

An app reads rainfall from `v1`. The provider then releases `v2`, which changes almost everything that a client would hard-code:

|              | `v1`                     | `v2`                      |
| ------------ | ------------------------ | ------------------------- |
| Route        | `/stations/{code}/rain`  | `/hourly`                 |
| Inputs       | `code`, `from`, `until`  | `site`, `begin`, `finish` |
| Reply        | `observed.rain`          | `observed.depth`          |
| Output label | Precipitation amount     | Accumulated precipitation |
| Output ID    | `a14`, meaning version 1 | `a14`, meaning version 1  |

The app makes the same call each time, `client.read('A', source, requirement)`:

| Read                                          | Result                                      | Why                                                                                             |
| --------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1. On `v1`                                    | 13                                          | Every label matches. The session learns the IDs                                                 |
| 2. The first after `v2` is released           | Refused, `stale_reply`                      | `v2` is fetched, and has another route than the request built from `v1`. The reply is discarded |
| 3. The next                                   | **14, from `/hourly` and `observed.depth`** | The session knows every ID from read 1, so the new wording does not matter                      |
| 4. After `v3` is fetched. It holds a forecast | Refused, `incompatible_definition`          | The ID is the same, but its meaning version and scope are not. No request is sent               |

If `v2` had changed something else and kept the route and the inputs, read 2 would have
[returned the value](decisions/2026-12-30-read-a-reply-after-the-contract-changed.md).

In read 4, `forecast.depth` is a number in millimetres with a familiar name, and a tolerant client or a hurried developer could show it as
rainfall.

Read 3 depends on what the session learned in read 1. **A new session can follow the rename** if `v2` publishes
[`x-earlier-labels`](publisher-contract.md#earlier-labels) with "Precipitation amount" and the app's version of Cladogen reads the
list. The weather fixtures omit the list, so a new session refuses their `v2` as `no_match`.

These are the [weather fixtures](research/experiments/weather/publications.ts), and the
[session tests](../tests/session.test.ts) use them. The same requirement also reads a second provider, with its own routes and IDs.

## How a read works

```mermaid
flowchart TD
  R["Requirement<br/>what the app wants"] --> P
  C["OpenAPI document<br/>one contract version"] --> P
  H["Session history<br/>IDs learned from this provider"] --> P
  P["Propose<br/>pick a candidate"] -->|binding| V{"Validate<br/>the only candidate that fits?"}
  V -->|no| X["ReadError<br/>nothing sent"]
  V -->|yes| D["Host's adapter<br/>sends the GET"]
  D --> S{"Reply names the<br/>expected version?"}
  S -->|no| F{"Fetch the contract again<br/>Same version as the reply, same request<br/>and every output found?"}
  F -->|no| Z["Discard the reply<br/>ReadError: stale_reply"]
  F -->|yes| Q
  S -->|yes| Q{"Decode<br/>type, null, listed values"}
  Q -->|bad value| Y["ReadError<br/>no value returned"]
  Q -->|ok| O["Values<br/>and the session learns the IDs"]
  O -.-> H
```

Five choices shape it:

1. **A proposal has no authority.** [`propose`](../src/propose.ts) takes the first candidate that fits.
   [`validate`](../src/engine.ts) finds the candidates again for itself, and accepts the proposal only if it is the only one left. You can
   replace the proposer, even with something clever and unreliable, and it still can't get a wrong field accepted.
2. **A tie is a refusal.** If two fields fit equally well, picking one would be a guess. Most fields that Cladogen
   can't read still count towards a tie, because one of them may be the field you meant.
3. **It learns only from success.** A session records an ID after the reply decodes. History belongs to one provider, so the same ID
   from another provider proves nothing.
4. **Each refusal says what to do.** [Every code stands for a different remedy](usage.md#when-a-read-fails), such as asking again, telling the
   publisher, or hiding the figure. `dispatched` says whether a request was attempted.
5. **The host keeps control.** Cladogen has no network client, never retries and builds only GETs. The host chooses the providers and
   decides what to show. For a POST or a call that needs its own client, the host makes the call and Cladogen
   [reads the reply](usage.md#when-the-host-makes-the-call).

The library is TypeScript with no runtime dependencies. After the first read, the binding is reused for every station and hour until the
contract changes. On one desktop computer, a repeated read cost
[about 37 µs more](research/2026-12-22-value-free-binding-reuse/README.md#added-time-per-read) than a hand-written client. It hasn't been
timed on a phone.

## The price

**The work moves to the publisher.** Cladogen can use only what a contract says, so the publisher has to label its fields, state its units, give
every change a new contract version and name that version in each reply. The [publisher contract](publisher-contract.md) has the full list.

The public APIs we checked don't do this. In December 2026, Cladogen could read
[nothing as published](research/2026-12-25-public-api-documents/README.md) in the documents of GitHub, Stripe, Twilio, DigitalOcean
and the US Weather Service. About [1% of their fields](decisions/2026-12-25-aim-for-publishers-that-cooperate/README.md) had a title, and no
number had a unit in a form that Cladogen reads. GitHub's document changed every month for two years without changing its version.

So the first users are [people who own both the server and the app](decisions/2026-12-25-aim-for-publishers-that-cooperate/README.md). They
can label the contract once, and old copies of an app that nobody can update are already their problem.

**Some mistakes can't be detected.** If a publisher reuses an ID for another meaning, states the wrong unit, or changes the default of an input
that the app doesn't send, Cladogen can return a wrong value. It checks a reply against the contract, and can't check the contract
against the world.

## What the evidence shows

- **Cases written without seeing the code.** On 624 scored reads, [613 matched the predictions](research/2026-12-22-independent-run/README.md)
  and none returned a wrong value. **The run still failed its own gate:** one read was accepted that should have been refused. That bug
  is fixed. The cases are now public, so they are regression tests and can't be independent evidence again.
- **Compared with fixed paths,** on the 70 later reads in those cases that should succeed, a client that kept its first paths got 9 right.
  Cladogen got all 70. The cases were written to test the rules, so this doesn't say how often real APIs change in these ways.
- **Real documents.** In [9,813 offline reads](research/2026-12-25-public-api-documents/README.md) of those five documents, most with
  labels added by a script, there were no crashes and no wrong values.

No real publisher has adopted this, and no measurement shows that it saves work overall.

## What is not solved

- **The app finds operation IDs.** For a known operation, [`describeReply`](usage.md#list-what-a-reply-holds)
  lets an app offer a newly published value such as wind gusts. [`describeInputs`](usage.md#list-what-a-calculation-needs)
  lets the app see if it can supply a new calculation's required inputs.
- **The app owns transport and time limits.** [`readAsync`](usage.md#when-the-request-is-asynchronous) waits for the
  app's provider to download contracts and send requests.
- **Nothing is saved.** A session loses learned IDs on restart. The restarted app starts with the labels in the contract,
  including listed earlier labels.
- **It reads only some kinds of value:** numbers with a unit, text that lists its values, and lists of those. Free text, booleans and
  dates are [planned in stages](decisions/2026-12-25-read-kinds-of-field-in-stages.md).
- **It never writes.** It builds only GETs, with no request body.
- **It may only move the work.** Labelling a contract could cost more than the app releases it saves.
  [Project direction](direction.md#what-would-count-as-progress) says how to find out.

## Compared with what you may already use

| Approach                           | What it already solves                                   | What is left                                                            |
| ---------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Generated client,** from OpenAPI | Types, and a compile error when the contract changes     | Each change needs a rebuild and a release                               |
| **Protobuf**                       | Field numbers survive a rename, much like Cladogen's IDs | A field that moves to another message, and what its unit or meaning is  |
| **GraphQL**                        | Introspection, and `@deprecated` for a gradual change    | Queries name fields, so the old name must stay until every client moves |
| **Hypermedia links**               | Clients follow named links, so URLs can move             | Finding the right value in the body                                     |
| **Additive changes only**          | Nothing breaks. If you can keep to it, do                | Old fields stay for good, and an app can't tell if a meaning changed    |

## Where to go next

1. [Using Cladogen](usage.md): the API from the app's side.
2. [What a publisher must provide](publisher-contract.md): the other half of the agreement.
3. [What Cladogen promises](promises.md): each guarantee, with the bugs that the tests must catch.
4. [Project direction](direction.md): the ambition, and how far away it is.
5. [Decisions](decisions/): why each choice was made, and what would reopen it.
