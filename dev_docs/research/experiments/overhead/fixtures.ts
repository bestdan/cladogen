import type { Publication, Requirement } from '../../../../src';
import { amount } from '../weather/builders';
import { original } from '../weather/client/installed';
import { requirement } from '../weather/client/requirement';

export { revised } from '../weather/publications';
export { original, requirement };

const route = '/stations/{code}/rain';

// Four selections cover two measures in two scopes, so each needs its own evidence.
export const multiple: Publication = structuredClone(original);
Object.assign(
  multiple.paths[route].get.responses['200'].content['application/json'].schema.properties,
  amount('observed-snow', 'depth', 'Snow water equivalent', 'Observed', { id: 'a15', version: '1' })
    .properties,
  amount('forecast', 'rain', 'Precipitation amount', 'Forecast', { id: 'a16', version: '1' })
    .properties,
  amount('forecast-snow', 'depth', 'Snow water equivalent', 'Forecast', { id: 'a17', version: '1' })
    .properties,
);

const [rain] = requirement.outputs;
export const multipleRequirement: Requirement = {
  ...requirement,
  outputs: [
    rain,
    { ...rain, name: 'snow', label: 'Snow water equivalent' },
    { ...rain, name: 'nextAmount', scope: 'Forecast' },
    { ...rain, name: 'nextSnow', label: 'Snow water equivalent', scope: 'Forecast' },
  ],
};

// The publisher advances the contract version without moving anything this client reads.
export const reissued: Publication = { ...original, info: { title: 'A', version: 'v1-reissued' } };

// Each field has its own fraction, so reading the wrong one changes the value.
export function reading(n: number) {
  return {
    observed: { rain: n, depth: n + 0.5 },
    'observed-snow': { depth: n + 0.25 },
    forecast: { rain: n + 0.125 },
    'forecast-snow': { depth: n + 0.0625 },
  };
}
