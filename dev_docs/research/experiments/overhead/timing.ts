export type Batch = { steps: number; step(index: number): unknown };
export type Samples = Record<string, number[]>;

// Unused results could let the compiler drop the work that produced them.
let sink = 0;
function consume(result: unknown) {
  if (typeof result === 'number') sink += result;
  else for (const value of Object.values(result as object)) sink += Number(value);
}
export const consumed = () => sink;

// Batch i of every arm runs back to back, and a different arm goes first each time.
// Opening a batch is untimed.
export function time(
  arms: Record<string, () => Batch>,
  { warmup, batches }: { warmup: number; batches: number },
  clock: () => bigint = process.hrtime.bigint,
): Samples {
  const names = Object.keys(arms);
  const samples: Samples = Object.fromEntries(names.map(name => [name, []]));
  for (let batch = 0; batch < warmup + batches; batch++) {
    for (let turn = 0; turn < names.length; turn++) {
      const name = names[(batch + turn) % names.length];
      const { steps, step } = arms[name]();
      const start = clock();
      for (let i = 0; i < steps; i++) consume(step(i));
      const elapsed = Number(clock() - start);
      if (batch >= warmup) samples[name].push(elapsed / steps);
    }
  }
  return samples;
}

function quantile(sorted: number[], q: number) {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

export function summarize(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p5: quantile(sorted, 0.05),
    p25: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    p75: quantile(sorted, 0.75),
    p95: quantile(sorted, 0.95),
  };
}

export const differences = (values: number[], from: number[]) => values.map((v, i) => v - from[i]);
