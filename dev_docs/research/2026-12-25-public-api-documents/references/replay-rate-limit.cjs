// Replays one change GitHub published: version 2026-03-10 removes `rate` from GET /rate_limit, and says
// to read `resources.core` instead. The label, unit and scope wording are ours. The change is GitHub's.
//
//   pnpm test && node replay-rate-limit.cjs <repository root> <2022-11-28.json> <2026-03-10.json>
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const [root, ...files] = process.argv.slice(2);
const { session } = require(resolve(root, 'dist/src/index.js'));

const [before, after] = files.map(file => {
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  Object.assign(doc.components.schemas['rate-limit'].properties.remaining, {
    title: 'Remaining requests',
    'x-unit': 'requests',
  });
  const follow = ref => ref.slice(2).split('/').reduce((node, key) => node[key], doc);
  const expand = node => {
    if (node === null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (node.$ref) return expand(follow(node.$ref));
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, expand(value)]));
  };
  const { get } = doc.paths['/rate_limit'];
  const { schema } = expand(get.responses['200']).content['application/json'];
  get.responses = { 200: { content: { 'application/json': { schema } } } };
  return doc;
});
const resources = { core: { remaining: 41 }, search: { remaining: 7 } };
const replies = { before: { resources, rate: { remaining: 41 } }, after: { resources } };

for (const holders of [undefined, ['core'], ['rate'], ['rate', 'core']]) {
  const client = session();
  const read = (doc, body) => {
    const scope = holders ? 'Main quota' : null;
    const wanted = {
      operationId: 'rate-limit/get',
      contexts: holders && { 'Main quota': holders },
      outputs: [{
        name: 'left',
        label: 'Remaining requests',
        scope,
        type: 'number',
        unit: 'requests',
      }],
    };
    try {
      return client.readReply(doc.info.title, doc, wanted, {
        contractVersion: doc.info.version,
        body,
      }).left;
    } catch (error) {
      return `${error.code}: ${error.message}`;
    }
  };
  console.log(
    JSON.stringify({
      holders,
      before: read(before, replies.before),
      after: read(after, replies.after),
    }),
  );
}
