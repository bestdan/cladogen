import type { Binding } from '../../../../../src/contract';
import { amount, input, publish } from '../builders';

export const original = publish(
  'A',
  'v1',
  '/stations/{code}/rain',
  'readRain',
  'Hourly precipitation',
  { id: 'a10', version: '1' },
  [
    input('code', 'path', 'Station', 'a11'),
    input('from', 'query', 'Interval start', 'a12', 'date-time'),
    input('until', 'query', 'Interval end', 'a13', 'date-time'),
  ],
  amount('observed', 'rain', 'Precipitation amount', 'Observed', { id: 'a14', version: '1' }),
);

export const binding: Binding = {
  provider: 'A',
  contractVersion: 'v1',
  operationId: 'readRain',
  inputs: {
    station: { name: 'code', in: 'path' },
    start: { name: 'from', in: 'query' },
    end: { name: 'until', in: 'query' },
  },
  outputs: [{ name: 'amount', scope: 'Observed', path: ['observed', 'rain'] }],
};
