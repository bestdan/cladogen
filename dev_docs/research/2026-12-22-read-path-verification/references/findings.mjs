// Replays the two sequences in this record's findings and prints what each read returned.
//
//   pnpm test && node dev_docs/research/2026-12-22-read-path-verification/references/findings.mjs
//
// Run from the repository root. Needs only the compiled library and fixtures in dist.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const load = createRequire(resolve('dist/index.js'));
const { offline, session } = load('./src');
const { evolve } = load('./dev_docs/research/experiments/weather/evolving');
const { requirement } = load('./dev_docs/research/experiments/weather/client/requirement');

const plain = {
  moved: false,
  title: 'Precipitation amount',
  ids: 'kept',
  version: '1',
  extra: 'none',
  release: 1,
};
const body = {
  observed: { rain: 'observed.rain', twin: 'observed.twin', inches: 'observed.inches' },
  forecast: { outlook: 'forecast.outlook' },
};
// Number each field, then print names, because a decoded value must be a number.
const names = [];
const numbered = JSON.parse(
  JSON.stringify(body),
  (_, v) => typeof v === 'string' ? names.push(v) - 1 : v,
);

function start(first) {
  let live = first;
  const client = session();
  const source = offline(() => evolve('A', live), () => numbered);
  return {
    publish(contract) {
      live = contract;
      console.log('  publish', contract.extra);
    },
    read(station, ...outputs) {
      const { inputs, outputs: [wanted] } = requirement;
      const caller = {
        ...requirement,
        inputs: { ...inputs, station: { ...inputs.station, value: station } },
        outputs: outputs.map(o => ({ ...wanted, ...o })),
      };
      let result;
      try {
        result = Object.values(client.read('A', source, caller)).map(n => names[n]).join(' and ');
      } catch (error) {
        result = 'refused: ' + error.code;
      }
      console.log('  read', station, JSON.stringify(outputs), '->', result);
    },
  };
}
const observed = { name: 'observed' };

console.log('Two known measures in one scope');
const tie = start({ ...plain, extra: 'forecast' });
tie.read('S17', observed, { name: 'forecast', scope: 'Forecast' });
tie.publish({ ...plain, extra: 'twin' });
tie.read('S17', observed);
tie.read('S17', observed);
tie.read('S18', observed);

console.log('A sibling read makes a working read refusable');
const sibling = start({ ...plain, ids: 'none', extra: 'inches' });
sibling.read('S17', observed);
sibling.read('S17', { name: 'inches', unit: 'in' });
sibling.read('S17', observed);
