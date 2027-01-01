// Compile with pnpm test first. Prints the inventory and elapsed time for the largest request.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { operationElements } from '../../../../dist/src/document.js';
import { describeInputs, ReadError } from '../../../../dist/src/index.js';

const here = import.meta.url;
const documents = JSON.parse(readFileSync(new URL('documents.json', here), 'utf8'));
const { file, sha256 } = documents.find(document => document.name === 'DigitalOcean');
const bytes = gunzipSync(readFileSync(new URL(file, here)));
if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
  throw Error('DigitalOcean differs from the pinned document');
}

const doc = JSON.parse(bytes);
const operations = operationElements('validate', doc);
const counts = {
  operations: operations.length,
  withBody: 0,
  listed: 0,
  complete: 0,
  bodiesListed: 0,
  bodiesRefused: 0,
  refused: {},
};
let largest;
for (const { operationId, route, body } of operations) {
  const withBody = body.requestBody !== undefined;
  if (withBody) counts.withBody++;
  try {
    const start = performance.now();
    const { entries, complete } = describeInputs(doc, operationId);
    const ms = performance.now() - start;
    counts.listed++;
    if (complete) counts.complete++;
    if (withBody) {
      counts.bodiesListed++;
      if (!largest || entries.length > largest.entries.length) {
        largest = { operationId, route, ms, complete, entries };
      }
    }
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    counts.refused[error.code] = (counts.refused[error.code] ?? 0) + 1;
    if (withBody) counts.bodiesRefused++;
  }
}
console.log(JSON.stringify({ ...counts, largest }, null, 2));
