# Cladogen

Cladogen is an experimental framework for client-side adaptation to API changes.
Can a client still find the same observation after a field moves or a provider renames it?
For example, a weather app should keep showing observed rainfall when its location in the
response changes, and refuse a forecast even if the field name and units match.

A caller specifies permitted providers, an operation, inputs and scoped numeric outputs.
A deterministic proposer selects references. The validator checks each reference before
constructing a GET and decoding the result.

The private workspace package exposes TypeScript source from [src](src/index.ts) with zero runtime
dependencies. The optional [Expo example](example/index.tsx) consumes it via a workspace link.
Only the example depends on React Native and Expo. There is no network client, write API or AI step.

See [project direction](dev_docs/direction.md) for the target behavior, the role of publisher
metadata and how to tell whether adaptation saves work.

## Try it

Use Node 24, pnpm 11, just and dprint as listed in [mise.toml](mise.toml).

```sh
pnpm install --frozen-lockfile
just check
```

Run `pnpm start` for the optional example. Tap **Read observation** twice. The synthetic reading
changes from 13 to 14 mm and the binding hit count increases from zero to one. To check Metro
compatibility separately, `pnpm bundle` exports temporary example bundles under `example/dist`.
Neither command is part of library validation.

## How reads work

```ts
import { offline, session } from 'cladogen';
import { original } from './dev_docs/research/experiments/weather/client/installed';
import { requirement } from './dev_docs/research/experiments/weather/client/requirement';

const source = offline(() => original, () => ({ observed: { rain: 13 } }));
const client = session();
const { amount } = client.read('A', source, requirement);
```

- Use a session per trust boundary. Each provider name identifies one trusted publisher. It must
  advance the revision on every contract change and honor the expected revision before execution.
- Each selection has its own cache entry. The key includes the full caller context including input
  values and permissions. Keep sessions short-lived. There is no persistence or size bound.
- `validate()` reports how each output matched in `proof.outputs`, keyed by the caller’s output name.
  For example, one read can match observed rainfall by ID and a forecast by label.
- A successful decode teaches provider-local identities, meaning versions, scopes and approved
  labels. Revoking an alias removes its authority. An incompatible version can block a label match.
- Each read validates the assembled binding and requests fresh values. Revision drift discards
  the reply, rediscovers and revalidates entries. The caller decides whether to try another read.
  Failed discovery leaves old entries unavailable. There is no automatic retry.
- A cooperating publisher may supply a local alias catalog. Pass `symbolic(requirement)` to the
  catalog, then pass its binding and facts to `validate` with the original requirement and
  provider-specific history. Only use trusted facts. See [catalog controls](tests/catalog.test.ts).
  Session reads never consult the catalog automatically.

The synchronous API accepts typed plain JSON in a narrow OpenAPI subset. It supports required string
path and query parameters, JSON object paths and finite numbers or null. Callers supply trusted
contracts and adapters. Cladogen does not authenticate publishers or parse arbitrary OpenAPI.
See the [migration inventory](dev_docs/migration.md) for evidence and limits.
