// The same world for tla-ts, which tries every order. Exported functions that change state are actions, and those that
// return a boolean are invariants. The host's promises settle only in `deliver`, so tla-ts runs the prototype's own
// `async` code and tries other actions wherever it waits.
import { session } from '../../../../src';
import { type Fault, type Session, world } from './world';

// run.mjs changes these for each planted mistake.
const faults: Fault[] = ['none', 'none'];
const teaches = true;
const cancels = false;

const waiting: (() => void)[] = [];
let started = 0;
let ended = 0;
let published = false;
let taught = false;
let cancelled = false;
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

export const start = () => {
  if (started >= faults.length) return;
  const fault = faults[started];
  started += 1;
  void w.read(started === 1 ? 'S1' : 'S2', fault).then(() => {
    ended += 1;
  });
};
export const publish = (contract: 'rerouted' | 'swapped') => {
  if (published) return;
  published = true;
  w.publish(contract);
};
export const teach = () => {
  if (!teaches || taught) return;
  taught = true;
  w.readOldReply();
};
export const cancel = () => {
  if (!cancels || cancelled || !started || ended) return;
  cancelled = true;
  w.cancel(0);
};
export const deliver = (index: 0 | 1) => {
  if (index < waiting.length) waiting.splice(index, 1)[0]();
};

export const safe = () => w.bad() === 'none';
export const settles = () => waiting.length > 0 || ended === started;
