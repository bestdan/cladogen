import { propose, validate } from '../../../../src';
import { multiple, multipleRequirement, original, reading, requirement } from './fixtures';
import { type Arm, arms, count, open, scenarios } from './harness';
import { type Batch, consumed, time } from './timing';

// Runs one job and prints it as JSON. measure.mjs starts a process per job, so
// one scenario's compiled code and heap cannot affect another's.
const [job, name = '', armName = ''] = process.argv.slice(2);
const arm = armName as Arm;
const budget = { warmup: 30, batches: 100 };

function batch(scenario: string, which: Arm): Batch {
  const { steps } = scenarios[scenario];
  return { steps, step: open(scenario, which, steps).step };
}

// The JSON and copying arms repeat what session.read does with the same inputs.
// They are reconstructions: the real calls cannot be timed separately from outside.
function parts() {
  const prior = new Map();
  const binding = propose(requirement, original, prior);
  const { identities } = validate(requirement, original, prior, binding);
  const repeat = (step: () => number) => (): Batch => ({ steps: 500, step });
  const copy = <T>(data: T): T => JSON.parse(JSON.stringify(data));
  return time({
    handWritten: () => batch('warm', 'handWritten'),
    session: () => batch('warm', 'session'),
    validate: repeat(() =>
      validate(requirement, original, identities, binding).request.path.length
    ),
    callerJson: repeat(() => {
      const c = copy(requirement);
      const lookup = JSON.stringify(c);
      const key = JSON.stringify({ ...c, outputs: [c.outputs[0]] });
      return lookup.length + key.length + Number(JSON.stringify(requirement) === JSON.stringify(c));
    }),
    publicationCopy: repeat(() => copy(original).info.version.length),
    propose: repeat(() => propose(requirement, original, identities).operationId.length),
  }, budget);
}

function heap(which: Arm) {
  if (!globalThis.gc) throw new Error('run with --expose-gc');
  const steps = 10_000;
  const trial = open('station', which, steps);
  trial.step(0);
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 1; i < steps; i++) trial.step(i);
  globalThis.gc();
  const bytes = process.memoryUsage().heapUsed - before;
  // Reading through the trial afterwards keeps its entries reachable until here.
  return { reads: steps - 1, bytes, retained: trial.retained() };
}

function first(which: Arm) {
  const { step } = open('cold', which, 1);
  const start = process.hrtime.bigint();
  const { amount } = step(0);
  const elapsed = Number(process.hrtime.bigint() - start);
  if (amount !== 1) throw new Error('unexpected reading');
  return elapsed;
}

function counts() {
  const steps = 100;
  return Object.fromEntries(
    Object.keys(scenarios).map(scenario => [
      scenario,
      Object.fromEntries(arms.map(which => {
        const { totals, retained } = count(scenario, which, steps);
        const perRead = Object.fromEntries(
          Object.entries(totals).map(([key, value]) => [key, value / steps]),
        );
        return [which, { perRead, retainedAfter: retained() }];
      })),
    ]),
  );
}

function fixtures() {
  const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data));
  return {
    publicationBytes: bytes(original),
    multiplePublicationBytes: bytes(multiple),
    requirementBytes: bytes(requirement),
    multipleRequirementBytes: bytes(multipleRequirement),
    responseBytes: bytes(reading(1)),
  };
}

const jobs: Record<string, () => unknown> = {
  scenarios: () => Object.keys(scenarios),
  fixtures,
  counts,
  heap: () => heap(arm),
  first: () => first(arm),
  parts: () => ({ ...budget, samples: parts() }),
  control: () => ({
    ...budget,
    samples: time({
      handWritten: () => batch('warm', 'handWritten'),
      again: () => batch('warm', 'handWritten'),
    }, budget),
  }),
  time: () => ({
    ...budget,
    steps: scenarios[name].steps,
    samples: time({
      handWritten: () => batch(name, 'handWritten'),
      session: () => batch(name, 'session'),
    }, budget),
  }),
};
const result = jobs[job]();
if (!Number.isFinite(consumed())) throw new Error('a result was not a number');
console.log(JSON.stringify(result));
