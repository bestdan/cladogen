// How often do public APIs add an optional input to a GET operation, or change its default?
//
//   node dev_docs/research/experiments/input-changes/count.mjs [--list]
//
// Compares documents from December 2024 with the newer ones pinned in ../public-apis/documents.json.
// It downloads about 45 MB, from fixed commits, and never calls a live API. Operations are matched by
// path, ignoring the names of path parameters. --list prints every difference, to read by hand.
//
// The counts follow every `$ref`. Those that say "in place" leave out a parameter that is a `$ref`, and a
// default whose schema is one, as a reader that follows none would.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: { list } } = parseArgs({ options: { list: { type: 'boolean' } } });
const raw = 'https://raw.githubusercontent.com/';
const before = {
  GitHub: raw + 'github/rest-api-description/a6a16d47e3d324365913e62e72304063d5ca359e'
    + '/descriptions/api.github.com/api.github.com.json',
  Stripe: raw + 'stripe/openapi/f0a1a3ef6a1f0deb7ddeb7ff8a65d36283477c5a/openapi/spec3.json',
  Twilio: raw + 'twilio/twilio-oai/08b58e75e1aa6710587b5b65d585117354fac797'
    + '/spec/json/twilio_api_v2010.json',
};
const pinned = JSON.parse(
  readFileSync(new URL('../public-apis/documents.json', import.meta.url), 'utf8'),
);

async function load(url) {
  const reply = await fetch(url);
  if (!reply.ok) throw Error(`${reply.status} from ${url}`);
  return reply.json();
}

// The parameters of each GET operation, with what a caller could compare.
function readInputs(doc) {
  const follow = node => {
    while (node?.$ref) {
      node = node.$ref.slice(2).split('/').reduce((n, key) => n?.[key.replaceAll('~1', '/')], doc);
    }
    return node;
  };
  return new Map(
    Object.entries(doc.paths).filter(([, item]) => item.get).map(([route, item]) => {
      const parameters = [...item.parameters ?? [], ...item.get.parameters ?? []]
        .map(node => ({ p: follow(node), inPlace: !node.$ref }));
      return [
        route.replace(/\{[^}]*\}/g, '{}'),
        new Map(
          parameters.map(({ p, inPlace }) => [
            `${p.in} ${p.name}`,
            {
              optional: p.in !== 'path' && p.required !== true,
              value: JSON.stringify(follow(p.schema)?.default),
              text: p.description ?? '',
              inPlace,
              valueInPlace: JSON.stringify(p.schema?.default),
            },
          ]),
        ),
      ];
    }),
  );
}

function difference(previous, input, value) {
  if (!previous) return 'added';
  if (previous[value] !== input[value]) return 'default changed';
  if (previous.text !== input.text) return 'only reworded';
}

const results = await Promise.all(
  Object.entries(before).map(async ([name, url]) => {
    const [old, now] = (await Promise.all([
      load(url),
      load(pinned.find(document => document.name === name).url),
    ])).map(readInputs);
    const inputs = [...now.values()].flatMap(found => [...found.values()])
      .filter(input => input.optional);
    const count = {
      'optional inputs now': inputs.length,
      'with a default': inputs.filter(input => input.value !== undefined).length,
      'with a default in place':
        inputs.filter(input => input.inPlace && input.valueInPlace !== undefined).length,
      'default only in prose':
        inputs.filter(({ value, text }) => value === undefined && /default/i.test(text)).length,
      'operations in both': 0,
      added: 0,
      'added with a default': 0,
      'default changed': 0,
      'only reworded': 0,
      'operations with a new input or default': 0,
      'operations with any change': 0,
      'with a new input or default in place': 0,
      'with any change in place': 0,
    };
    const lines = [];
    for (const [route, was] of old) {
      if (!now.has(route)) continue;
      count['operations in both']++;
      const kinds = new Set();
      const kindsInPlace = new Set();
      for (const [key, input] of now.get(route)) {
        if (!input.optional) continue;
        const previous = was.get(key);
        if (input.inPlace) {
          kindsInPlace.add(difference(previous?.inPlace && previous, input, 'valueInPlace'));
        }
        const kind = difference(previous, input, 'value');
        if (!kind) continue;
        kinds.add(kind);
        count[kind]++;
        if (kind === 'added' && input.value !== undefined) count['added with a default']++;
        lines.push([name, route, key, kind, previous, input].map(part => JSON.stringify(part)));
      }
      const important = found => found.has('added') || found.has('default changed');
      if (important(kinds)) count['operations with a new input or default']++;
      if (kinds.size) count['operations with any change']++;
      if (important(kindsInPlace)) count['with a new input or default in place']++;
      if (important(kindsInPlace) || kindsInPlace.has('only reworded')) {
        count['with any change in place']++;
      }
    }
    return { name, count, lines };
  }),
);
console.table(Object.fromEntries(results.map(({ name, count }) => [name, count])));
if (list) { for (const line of results.flatMap(({ lines }) => lines)) console.log(line.join(' ')); }
