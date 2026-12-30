// Runs random orders of reads, contract changes and deliveries through world.ts, and prints what broke.
//
//   node search.ts <worlds> <seed>
import { session } from '../../../../src';
import { type Contract, type Fault, type Session, type Station, world } from './world';

const [worlds, first] = process.argv.slice(2).map(Number);
let seed = first;
// A fixed generator, so that a seed gives the same worlds on every machine.
const pick = <T>(choices: readonly T[]): T => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return choices[(seed >> 8) % choices.length];
};
const acts = [
  ...Array<'deliver'>(12).fill('deliver'),
  ...Array<'publish'>(6).fill('publish'),
  ...Array<'read'>(11).fill('read'),
  'teach',
  ...Array<'cancel'>(3).fill('cancel'),
] as const;
const contracts: Contract[] = ['base', 'moved', 'rerouted', 'swapped'];
const stations: Station[] = ['S1', 'S2'];
const faults: Fault[] = ['none', 'none', 'none', 'outage', 'thrown', 'garbled', 'withdrawn'];

async function search() {
  const broken: Record<string, number> = {};
  const reached: Record<string, number> = {};
  for (let i = 0; i < worlds; i++) {
    const waiting: (() => void)[] = [];
    let running = 0;
    const w = world(
      session() as unknown as Session,
      (_label, effect) =>
        new Promise((resolve, reject) => {
          waiting.push(() => {
            try {
              resolve(effect());
            } catch (error) {
              reject(error);
            }
          });
        }),
    );
    // Lets everything that a delivery woke run until it waits again.
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const deliver = async () => {
      const next = pick(waiting);
      waiting.splice(waiting.indexOf(next), 1);
      next();
      await settle();
    };
    for (let step = 0; step < 14; step++) {
      const act = pick(acts);
      if (act === 'deliver' && waiting.length) await deliver();
      if (act === 'publish') w.publish(pick(contracts));
      if (act === 'teach') w.readOldReply();
      if (act === 'cancel') {
        w.cancel(pick([0, 1, 2]));
        await settle();
      }
      if (act === 'read') {
        running++;
        void w.read(pick(stations), pick(faults)).then(() => running--);
        await settle();
      }
    }
    while (waiting.length) await deliver();
    const bad = running ? 'a read never settles' : w.bad();
    if (bad !== 'none') broken[bad] = (broken[bad] ?? 0) + 1;
    for (const [state, times] of Object.entries(w.seen)) {
      reached[state] = (reached[state] ?? 0) + times;
    }
  }
  console.log(JSON.stringify({ broken, reached }));
}
void search();
