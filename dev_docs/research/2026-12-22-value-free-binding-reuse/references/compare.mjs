// Prints the timing tables in this record from the summaries beside it.
//
//   node dev_docs/research/2026-12-22-value-free-binding-reuse/references/compare.mjs
//
// Each cell is one run's median paired difference, session minus hand-written, in microseconds.
// A `*` marks a run in which the hand-written client was over 1.5 times its fastest run in that
// scenario. Its code is the same in every run, so other work on the machine slowed both clients.
import { readFileSync } from 'node:fs';

const versions = ['before', 'after'];
const runs = versions.map(version =>
  [1, 2, 3, 4, 5].map(i =>
    JSON.parse(readFileSync(new URL(`run-${i}-${version}.json`, import.meta.url), 'utf8'))
  )
);
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)] : (sorted[half - 1] + sorted[half]) / 2;
};
const micro = ns => (ns / 1000).toFixed(1);

function row(name, timing) {
  const timed = runs.map(list => list.map(timing));
  const fastest = Math.min(...timed.flat().map(t => t.handWritten.median));
  const cells = timed.map(list => {
    const all = list.map(({ handWritten, session }) => ({
      delta: session.pairedDelta.median,
      slow: handWritten.median > 1.5 * fastest,
    }));
    const steady = all.filter(t => !t.slow).map(t => t.delta);
    return [
      all.map(t => micro(t.delta) + (t.slow ? '*' : '')).join(' / '),
      micro(median(steady)),
    ];
  });
  console.log('| ' + [name, ...cells.flat()].join(' | ') + ' |');
}
console.log('| Scenario | Before, each run | Median | After, each run | Median |');
console.log('| --- | --- | --- | --- | --- |');
for (const name of Object.keys(runs[0][0].counts)) row(name, r => r.nanosecondsPerStep[name]);
row('first read in a process', r => r.firstReadInProcess);
