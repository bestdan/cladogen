# Cladogen

<img src="assets/banner.svg" alt="An evolutionary tree with a different shell at each tip. An orange path leads to the shell where a hermit crab lives." width="720">

**Cladogen aims to let an ordinary app keep reading an API after the API changes, with no AI model and no app update.**

An AI agent with an MCP server can cope with a renamed field or a moved endpoint, because a model reads the new description and
adapts. An ordinary app can't. Its paths are fixed in its code, so it breaks until someone ships a new version. Cladogen is an
experiment in closing that gap with fixed rules in place of the model.

The app says what it wants, not where it is:

```ts
outputs: [{
  name: 'amount',
  label: 'Precipitation amount',
  scope: 'Observed',
  type: 'number',
  unit: 'mm',
}];
```

Cladogen finds that value in the provider's OpenAPI document, builds the GET and checks the reply. When a new contract version arrives:

| What the provider did                                                                | What the app gets                                                           |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Moved the value to another field, under a new route                                  | The same measure, once the new contract is fetched                          |
| Renamed it and [listed its old label](dev_docs/publisher-contract.md#earlier-labels) | The same measure, even after a restart, if the app's version reads the list |
| Renamed its label, and kept its published ID                                         | The same measure, if this session has read it before                        |
| Put a forecast there, with the same name and unit, and said so                       | A refusal, because a forecast is not an observation                         |
| Published two fields that fit equally well                                           | A refusal, because choosing one would be a guess                            |

**Start with [why Cladogen exists, and how it works](dev_docs/overview.md).** It covers the comparison with MCP, a worked example, the
design and the open problems.

## Status

**The goal** is an app that reads a publisher's contract and can use the API straight away, as an agent would, then adapts by itself when
the API changes and offers what is new. [The north star](dev_docs/direction.md#the-north-star) has the full version. What follows is how
far it has got.

This is a research prototype, in a private workspace package that isn't published to npm. It is TypeScript source with no runtime
dependencies.

- **It works today** for GETs that return numbers with a unit, text that lists its values, and lists of those. A host can also use it
  to read the reply to a call that it makes itself, such as a POST.
- **A live app can use `readAsync`** with its own transport. Reads that need the same contract share one download.
  [See the asynchronous provider example](dev_docs/usage.md#when-the-request-is-asynchronous).
- **Fetch a contract at startup or in the background** with `await client.update(name, source)`. Each read still checks the version
  on its reply. A new session starts with an empty cache. [Update a contract before a read](dev_docs/usage.md#update-a-contract-before-a-read).
- **It needs a publisher that cooperates.** The public APIs we checked don't label their fields well enough. It is aimed first at people
  who own both the server and the app.
- **Not built:** listing what an API offers, remembering anything after a restart, a network client, and writes. See
  [how far away the goal is](dev_docs/direction.md#how-far-away-it-is).

## Try it

Use Node 24, pnpm 11, just and dprint as listed in [mise.toml](mise.toml).

```sh
pnpm install --frozen-lockfile
just check
```

Run `pnpm start` for the optional [Expo example](example/index.tsx), the only part that depends on React Native and Expo. The first
synthetic rainfall request fails on purpose, so that you can try the retry. Tap **Try again** to read 13 mm, then **Read observation** to read 14 mm.
`pnpm bundle` checks Metro compatibility by exporting temporary example bundles under `example/dist`. Neither command is part of `just check`.

## Documentation

<a id="send-every-value-you-rely-on"></a>

| To                                             | Read                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Understand the idea and the design             | [Why Cladogen exists, and how it works](dev_docs/overview.md)                                                                  |
| Read values in an app                          | [Using Cladogen](dev_docs/usage.md), and why to [send every value you rely on](dev_docs/usage.md#send-every-value-you-rely-on) |
| Handle a refusal                               | [When a read fails](dev_docs/usage.md#when-a-read-fails)                                                                       |
| Publish an API that it can read                | [What a publisher must provide](dev_docs/publisher-contract.md)                                                                |
| Know what is guaranteed                        | [What Cladogen promises](dev_docs/promises.md)                                                                                 |
| See where it is going                          | [Project direction](dev_docs/direction.md)                                                                                     |
| Contribute, or see the evidence behind a claim | [Developer documentation](dev_docs/README.md)                                                                                  |

## Why the name?

Cladogen comes from _cladogenesis_, the splitting of one evolutionary lineage into several. The
root is the Greek _klados_, "branch".

APIs evolve too. Each provider is a lineage, and each contract version is a descendant that may have
moved or renamed its fields. A client built for one ancestor has to adapt, and it faces a biologist's question:
are these two things related, or do they only look alike?

| In biology                                                        | In Cladogen                                                             |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Homology.** A bat's wing and a human hand share an origin.      | Observed rainfall moves to a new path. It is still the same measure.    |
| **Convergence.** Bird and insect wings do one job, evolved apart. | A forecast has the same field name and unit. It is a different measure. |

Cladogen aims to follow the first and refuse the second. When the evidence cannot tell them apart, it
refuses the read. It relies on publishers never reusing an ID for another meaning. See
[what a publisher must provide](dev_docs/publisher-contract.md).

The mascot is a hermit crab. It outgrows one shell and moves into another, and it is still the same
crab. In the banner, each shell is a shape an API might take, and the crab is the reading you asked
for. The orange path is the evidence that leads to it. The [icon](assets/icon.svg) is the same crab,
with a C for its shell.

## License

[MIT](LICENSE), except for the copy of
[DigitalOcean's API document](dev_docs/research/experiments/public-apis/README.md#digitaloceans-document), which is under the Apache
License 2.0.
