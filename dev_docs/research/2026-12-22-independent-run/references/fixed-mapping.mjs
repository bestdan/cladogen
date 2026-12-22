// Replays the published cases against a client that keeps its first mapping for ever, and tabulates
// it beside what the runtime did. It reads the recorded results and never runs the library.
//   node --no-warnings fixed-mapping.mjs <the kit's check.ts>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const { body, check, timeline } = await import(pathToFileURL(process.argv[2]).href);
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');

// The published route that a request used, and which published parameter carried each input role.
function mappingOf(document, request, inputs, outputs) {
  for (const [route, { get }] of Object.entries(document.paths)) {
    const names = [...route.matchAll(/\{(.+?)\}/g)].map(m => m[1]);
    const pattern = route.split(/\{.+?\}/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const match = RegExp(`^${pattern.join('([^/]+)')}$`).exec(request.path);
    if (!match) continue;
    const sent = [
      ...names.map((name, i) => ({ in: 'path', name, value: decodeURIComponent(match[i + 1]) })),
      ...Object.entries(request.query).map(([name, value]) => ({ in: 'query', name, value })),
    ];
    if (sent.length !== get.parameters.length) continue;
    const roles = sent.map(p => Object.keys(inputs).filter(r => inputs[r] === p.value));
    if (roles.some(r => r.length !== 1)) return;
    return { shape: route.replace(/\{.+?\}/g, '{}'), parameters: sent, outputs };
  }
}

// Whether the provider still serves that route with those parameters, and nothing more is required.
function served(document, mapping) {
  const found = Object.entries(document.paths)
    .find(([route]) => route.replace(/\{.+?\}/g, '{}') === mapping.shape);
  if (!found) return false;
  const query = list => list.filter(p => p.in === 'query').map(p => p.name).sort();
  return isDeepStrictEqual(query(found[1].get.parameters), query(mapping.parameters));
}

const at = (value, path) =>
  path.reduce((v, k) => v && Object.hasOwn(v, k) ? v[k] : undefined, value);
const total = {};
const examples = {};
for (const domain of ['weather', 'infra', 'science']) {
  const { cases, keys } = check({
    inputs: read(`${domain}.inputs.json`),
    keys: read(`${domain}.keys.json`),
  });
  const results = JSON.parse(read(`${domain}.result.json`)).reads;
  const find = (list, c, start, id) =>
    list.find(e => e.case === c && e.start === start && e.read === id);
  for (const [id, c] of cases) {
    for (const { name: start } of c.starts) {
      const first = new Map();
      for (const { read: r, live } of timeline(c, start)) {
        if (r.catalog || r.reply?.fault) continue;
        const key = find(keys, id, start, r.id);
        const { document } = live.get(r.provider);
        const who = r.provider + ' ' + r.requirement;
        const fixed = first.get(who);
        if (!fixed) {
          if (key.outcome !== 'accept') continue;
          const outputs = Object.entries(key.outputs).map(([name, o]) => [name, o.path]);
          const mapping = mappingOf(document, key.request, r.inputs, outputs);
          if (mapping) first.set(who, { mapping, version: document.info.version });
          continue;
        }
        if (document.info.version === fixed.version) continue;
        const paths = fixed.mapping.outputs;
        const values = paths.map(([, path]) => at(body(r, live), path));
        const returned = served(document, fixed.mapping)
          && values.every(v => v === null || typeof v === 'number');
        const { verdict } = find(results, id, start, r.id);
        // A disputed outcome has no right answer to compare with.
        if (key.disputed?.fields.includes('outcome')) continue;
        const should = key.outcome === 'accept'
          ? 'should succeed'
          : key.code === 'stale_reply'
          ? 'withheld once, contract changed'
          : 'should be refused';
        const right = key.outcome === 'accept'
          && paths.every(([name, path]) => isDeepStrictEqual(key.outputs[name]?.path, path));
        const mapped = !returned ? 'fails visibly' : right
          ? 'right value'
          : key.outcome === 'accept'
          ? 'WRONG VALUE'
          : 'returns data';
        const runtime = verdict === 'unsupported acceptance'
          ? 'accepted wrongly'
          : key.outcome === 'accept'
          ? (['match', 'disputed'].includes(verdict) ? 'right value' : verdict)
          : 'refused';
        const row = `${should} | ${mapped} | ${runtime}`;
        total[row] = (total[row] ?? 0) + 1;
        (examples[row] ??= []).push(`${id}/${start}/${r.id}`);
      }
    }
  }
}
console.log('what the key says | fixed mapping | runtime');
for (const [row, count] of Object.entries(total).sort()) {
  console.log(String(count).padStart(4), row, '  e.g.', examples[row].slice(0, 3).join(', '));
}
