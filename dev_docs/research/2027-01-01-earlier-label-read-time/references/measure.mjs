// Compare rainfall reads in two compiled builds. Pass the paths to their index.js files.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const [base, head] = process.argv.slice(2).map(file => require(resolve(file)));
const label = 'Precipitation amount';
const wanted = {
  allowedProviders: ['A'],
  operation: 'Hourly precipitation',
  inputs: { station: { label: 'Station', type: 'string', value: 'S17' } },
  mediaType: 'application/json',
  outputs: [{ name: 'amount', label, scope: 'Observed', type: 'number', unit: 'mm' }],
};

function readWith(runtime, history, warm) {
  const schema = {
    type: 'object',
    properties: {
      depth: {
        type: 'number',
        title: history ? 'Accumulated precipitation' : label,
        'x-unit': 'mm',
        'x-scope': 'Observed',
        'x-identity': { id: 'a14', version: '1' },
        ...(history && { 'x-earlier-labels': [label] }),
      },
    },
  };
  const doc = {
    openapi: '3.1.0',
    info: { title: 'A', version: 'v1' },
    paths: {
      '/hourly': {
        get: {
          operationId: 'hourly',
          summary: wanted.operation,
          parameters: [{
            name: 'site',
            in: 'query',
            required: true,
            description: 'Station',
            schema: { type: 'string' },
          }],
          responses: { 200: { content: { 'application/json': { schema } } } },
        },
      },
    },
  };
  const source = {
    discover: () => doc,
    dispatch: () => ({ contractVersion: 'v1', body: { depth: 14 } }),
  };
  const client = warm ? runtime.session() : undefined;
  const read = () => (client ?? runtime.session()).read('A', source, wanted).amount;
  assert.equal(read(), 14);
  return read;
}

const names = ['base current', 'head current', 'head earlier'];
const batchSize = 2000;

for (const warm of [false, true]) {
  const arms = [
    readWith(base, false, warm),
    readWith(head, false, warm),
    readWith(head, true, warm),
  ];
  const samples = arms.map(() => []);
  for (let batch = 0; batch < 12; batch++) {
    for (let step = 0; step < arms.length; step++) {
      const i = (step + batch) % arms.length;
      let sum = 0;
      const start = performance.now();
      for (let n = 0; n < batchSize; n++) sum += arms[i]();
      const elapsed = performance.now() - start;
      assert.equal(sum, 14 * batchSize);
      if (batch >= 3) samples[i].push(elapsed * 1000 / batchSize);
    }
  }
  for (const [i, array] of samples.entries()) {
    const median = array.sort((a, b) => a - b)[Math.floor(array.length / 2)];
    console.log(warm ? 'reused' : 'fresh ', names[i], median.toFixed(2), 'µs/read');
  }
}
