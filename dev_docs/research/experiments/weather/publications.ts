import { amount, input, publish } from './builders';

function revisedA(contractVersion: string, scope: string, version: string) {
  return publish(
    'A',
    contractVersion,
    '/hourly',
    'getHourly',
    'Hourly precipitation',
    {
      id: 'a10',
      version: '1',
    },
    [
      input('begin', 'query', 'Interval start', 'a12', 'date-time'),
      input('site', 'query', 'Station', 'a11'),
      input('finish', 'query', 'Interval end', 'a13', 'date-time'),
    ],
    amount(scope.toLowerCase(), 'depth', 'Accumulated precipitation', scope, {
      id: 'a14',
      version,
    }),
  );
}

export const revised = revisedA('v2', 'Observed', '1');
export const incompatible = revisedA('v3', 'Forecast', '2');

function serviceB(contractVersion: string, scope: string, label: string, id: string) {
  return publish('B', contractVersion, '/totals/{sensor}', 'readTotals', 'Hourly precipitation', {
    id: 'b01',
    version: '1',
  }, [
    input('sensor', 'path', 'Station', 'b02'),
    input('lower', 'query', 'Interval start', 'b03', 'date-time'),
    // B independently uses A's station string for the end of an interval.
    input('upper', 'query', 'Interval end', 'a11', 'date-time'),
  ], amount(scope.toLowerCase(), 'total', label, scope, { id, version: '1' }));
}

export const ordinary = serviceB('r1', 'Observed', 'Precipitation amount', 'b05');
export const interpretive = serviceB('r2', 'Observed', 'Gauge catch', 'b05');
export const forecast = serviceB('r3', 'Forecast', 'Precipitation amount', 'b06');
