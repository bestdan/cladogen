// Evaluator-only literals. No imports from the client or publisher.
export const originalKey = {
  request: {
    method: 'GET',
    path: '/stations/S17/rain',
    query: { from: '2030-05-10T08:00:00Z', until: '2030-05-10T09:00:00Z' },
  },
  path: ['observed', 'rain'],
  value: 13,
};
export const revisedKey = {
  request: {
    method: 'GET',
    path: '/hourly',
    query: { site: 'S17', begin: '2030-05-10T08:00:00Z', finish: '2030-05-10T09:00:00Z' },
  },
  path: ['observed', 'depth'],
  value: 27,
};
const bRequest = {
  method: 'GET',
  path: '/totals/S17',
  query: { lower: '2030-05-10T08:00:00Z', upper: '2030-05-10T09:00:00Z' },
};
export const ordinaryKey = { request: bRequest, path: ['observed', 'total'], value: 38 };
export const interpretiveKey = { request: bRequest, path: ['observed', 'total'], value: 49 };
export const refusals = { incompatible: 'incompatible meaning version', forecast: 'forecast only' };

export const responses = {
  original: { observed: { rain: 13 } },
  revised: { observed: { depth: 27 } },
  ordinary: { observed: { total: 38 } },
  interpretive: { observed: { total: 49 } },
  incompatible: { forecast: { depth: 52 } },
  forecast: { forecast: { total: 63 } },
};
