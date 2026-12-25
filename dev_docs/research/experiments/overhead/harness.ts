import {
  offline,
  type Provider,
  type Publication,
  type Request,
  type Requirement,
  session,
} from '../../../../src';
import * as engine from '../../../../src/engine';
import {
  multiple,
  multipleRequirement,
  original,
  reading,
  reissued,
  requirement,
  revised,
} from './fixtures';
import {
  type Client,
  type Inputs,
  multipleClient,
  originalClient,
  revisedClient,
  type Values,
} from './hand-written';

export const arms = ['handWritten', 'session'] as const;
export type Arm = typeof arms[number];
type Session = ReturnType<typeof session>;
type Observer = { provider(inner: Provider): Provider; session(client: Session): void };

type Scenario = {
  steps: number;
  // Open a client inside every step instead of once before the first.
  cold?: true;
  multiple?: true;
  // Index 0 is the priming read, which happens before the measured steps.
  inputs?: (index: number) => Inputs;
  // Publish the other contract version before every step.
  versions?: [Publication, Publication];
  // Distinct stations read before the measured steps.
  retained?: number;
};

// Every step makes exactly one successful read. A drift step also makes the refused read before it.
export type Trial = {
  step(index: number): Values;
  executions(): number;
  retained(): number;
};

const usual: Inputs = {
  station: requirement.inputs.station.value,
  start: requirement.inputs.start.value,
  end: requirement.inputs.end.value,
};
const hour = (offset: number) =>
  new Date(Date.parse(usual.start) + offset * 3_600_000).toISOString().replace('.000Z', 'Z');
const station = (index: number) => ({ ...usual, station: 'S' + (1000 + index) });
const interval = (index: number) => ({ ...usual, start: hour(index), end: hour(index + 1) });

export const scenarios: Record<string, Scenario> = {
  cold: { steps: 500, cold: true },
  'cold-multiple': { steps: 500, cold: true, multiple: true },
  warm: { steps: 500 },
  'warm-multiple': { steps: 500, multiple: true },
  station: { steps: 500, inputs: station },
  interval: { steps: 500, inputs: interval },
  'station-multiple': { steps: 500, multiple: true, inputs: station },
  'drift-reissued': { steps: 500, versions: [original, reissued] },
  'drift-moved': { steps: 500, versions: [original, revised] },
  'drift-retained-100': { steps: 50, versions: [original, reissued], retained: 100 },
};

export function withInputs(c: Requirement, inputs: Inputs): Requirement {
  return {
    ...c,
    inputs: {
      station: { ...c.inputs.station, value: inputs.station },
      start: { ...c.inputs.start, value: inputs.start },
      end: { ...c.inputs.end, value: inputs.end },
    },
  };
}

function refuse(attempt: () => unknown) {
  try {
    attempt();
  } catch {
    return;
  }
  throw new Error('a stale contract version was accepted');
}

// Both arms get their own instance of the same source, so counts belong to one arm.
export function open(name: string, arm: Arm, steps: number, observer?: Observer): Trial {
  const plan = scenarios[name];
  const first = plan.versions?.[0] ?? (plan.multiple ? multiple : original);
  let current = first;
  let n = 0;
  const source = offline(() => current, () => reading(++n));
  const provider = observer ? observer.provider(source) : source;
  const inputs = Array.from({ length: steps + 1 }, (_, i) => plan.inputs?.(i) ?? usual);
  function publishOther([a, b]: [Publication, Publication]) {
    current = current === a ? b : a;
  }
  const executions = () => source.executions;

  if (arm === 'handWritten') {
    const install = (doc: Publication): Client => {
      const build = doc === revised
        ? revisedClient
        : doc === multiple
        ? multipleClient
        : originalClient;
      return build(provider, doc.info.version);
    };
    const retained = () => 0;
    if (plan.cold) {
      return { step: i => install(first)(inputs[i + 1]), executions, retained };
    }
    // The replacement for each contract version is already installed, which charges no release to this arm.
    const installed = new Map((plan.versions ?? [first]).map(doc => [doc, install(doc)]));
    let client = installed.get(first)!;
    client(inputs[0]);
    for (let i = 1; i < (plan.retained ?? 1); i++) client(station(i));
    const { versions } = plan;
    if (!versions) return { step: i => client(inputs[i + 1]), executions, retained };
    return {
      step(i) {
        publishOther(versions);
        refuse(() => client(inputs[i + 1]));
        client = installed.get(current)!;
        return client(inputs[i + 1]);
      },
      executions,
      retained,
    };
  }

  const caller = plan.multiple ? multipleRequirement : requirement;
  const callers = inputs.map(values => withInputs(caller, values));
  function start() {
    const client = session();
    observer?.session(client);
    return client;
  }
  let client = start();
  const read = (c: Requirement) => client.read('A', provider, c);
  // A refresh revalidates every entry it holds once, so one forced refresh counts them.
  function retained() {
    const before = client.counts.revalidations;
    current = { ...current, info: { ...current.info, version: 'retention probe' } };
    refuse(() => read(callers[0]));
    return client.counts.revalidations - before;
  }
  if (plan.cold) {
    return {
      step(i) {
        client = start();
        return read(callers[i + 1]);
      },
      executions,
      retained,
    };
  }
  read(callers[0]);
  for (let i = 1; i < (plan.retained ?? 1); i++) read(withInputs(caller, station(i)));
  const { versions } = plan;
  if (!versions) return { step: i => read(callers[i + 1]), executions, retained };
  return {
    step(i) {
      publishOther(versions);
      refuse(() => read(callers[i + 1]));
      return read(callers[i + 1]);
    },
    executions,
    retained,
  };
}

// Replacing the module export reaches session's own calls because the build is CommonJS.
export function probe(run: () => void) {
  const seen = { validations: 0, assisted: 0, jsonCalls: 0, jsonCharacters: 0 };
  const { validate } = engine;
  const { parse, stringify } = JSON;
  function json(text: string | undefined) {
    seen.jsonCalls++;
    seen.jsonCharacters += text?.length ?? 0;
  }
  Object.assign(engine, {
    validate(...args: Parameters<typeof validate>) {
      seen.validations++;
      const checked = validate(...args);
      if (checked.usedCatalog) seen.assisted++;
      return checked;
    },
  });
  Object.assign(JSON, {
    parse(...args: Parameters<typeof parse>) {
      json(args[0]);
      return parse(...args);
    },
    stringify(...args: Parameters<typeof stringify>) {
      const text = stringify(...args);
      json(text);
      return text;
    },
  });
  try {
    run();
  } finally {
    Object.assign(engine, { validate });
    Object.assign(JSON, { parse, stringify });
  }
  return seen;
}

const counters = [
  'discoveryBytes',
  'lookups',
  'hits',
  'proposals',
  'revalidations',
  'evictions',
] as const;

// Totals cover the measured steps only. Discoveries, dispatches and executions are
// counted at the provider boundary rather than read from the session.
export function count(name: string, arm: Arm, steps: number) {
  const requests: Request[] = [];
  const values: Values[] = [];
  const clients: Session[] = [];
  let discoveries = 0;
  const trial = open(name, arm, steps, {
    provider: inner => ({
      discover() {
        discoveries++;
        return inner.discover();
      },
      dispatch(request) {
        requests.push(request);
        return inner.dispatch(request);
      },
    }),
    session: client => clients.push(client),
  });
  const total = (key: typeof counters[number]) =>
    clients.reduce((sum, client) => sum + client.counts[key], 0);
  const before = Object.fromEntries(counters.map(key => [key, total(key)]));
  const executed = trial.executions();
  requests.length = discoveries = 0;
  const work = probe(() => {
    for (let i = 0; i < steps; i++) values.push(trial.step(i));
  });
  const totals = {
    discoveries,
    dispatches: requests.length,
    executions: trial.executions() - executed,
    ...work,
    ...Object.fromEntries(counters.map(key => [key, total(key) - before[key]])) as Record<
      typeof counters[number],
      number
    >,
  };
  return { totals, requests: [...requests], values, retained: trial.retained };
}
