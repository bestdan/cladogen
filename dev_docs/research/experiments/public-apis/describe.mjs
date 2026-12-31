// Run the real-document check first to populate the pinned cache, then compile with pnpm test.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { operationElements } from '../../../../dist/src/document.js';
import { describeReply, ReadError } from '../../../../dist/src/index.js';

const here = import.meta.url;
const documents = JSON.parse(readFileSync(new URL('documents.json', here), 'utf8'));
for (const { name, file, sha256 } of documents) {
  const bytes = file
    ? gunzipSync(readFileSync(new URL(file, here)))
    : readFileSync(new URL('.cache/' + sha256 + '.json', here));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw Error(name + ' differs from the pinned document');
  }
  const doc = JSON.parse(bytes);
  const counts = { listed: 0, complete: 0, capped: 0, refused: 0, noId: 0 };
  let largest;
  let largestUnderCap;
  for (const { operationId, route } of operationElements('validate', doc)) {
    if (operationId === undefined) {
      counts.noId++;
      continue;
    }
    try {
      const start = performance.now();
      const { entries, complete } = describeReply(doc, operationId);
      const ms = performance.now() - start;
      // Each visited place, including unknowns, emits exactly one entry.
      const size = entries.length;
      const capped = size === 10_000 && !complete;
      counts.listed++;
      counts.complete += Number(complete);
      counts.capped += Number(capped);
      const report = { operationId, route, size, ms: Number(ms.toFixed(2)) };
      const larger = other => !other || size > other.size || (size === other.size && ms > other.ms);
      if (larger(largest)) largest = report;
      if (!capped && larger(largestUnderCap)) largestUnderCap = report;
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      counts.refused++;
    }
  }
  console.log(JSON.stringify({ name, ...counts, largest, largestUnderCap }));
}
