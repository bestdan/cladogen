import type { Provider } from '../../../../src';

export type Inputs = { station: string; start: string; end: string };
export type Values = Record<string, number | null>;
export type Client = (inputs: Inputs) => Values;

function get(
  source: Provider,
  contractVersion: string,
  path: string,
  query: Record<string, string>,
) {
  const reply = source.dispatch({
    method: 'GET',
    path,
    query,
    provider: 'A',
    expectedContractVersion: contractVersion,
  });
  if (reply.contractVersion !== contractVersion) throw new Error('stale contract version');
  return reply.body;
}

function segment(value: string) {
  if (!value || value === '.' || value === '..') throw new Error('invalid station');
  return encodeURIComponent(value);
}

function member(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
    throw new Error('missing output');
  }
  return (value as Record<string, unknown>)[key];
}

function scalar(body: unknown, parent: string, field: string) {
  const value = member(member(body, parent), field);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('invalid scalar');
  }
  return value;
}

// Each function is what a developer would ship after reading one published contract.
export function originalClient(source: Provider, contractVersion: string): Client {
  return ({ station, start, end }) => {
    const path = `/stations/${segment(station)}/rain`;
    const body = get(source, contractVersion, path, { from: start, until: end });
    return { amount: scalar(body, 'observed', 'rain') };
  };
}

export function multipleClient(source: Provider, contractVersion: string): Client {
  return ({ station, start, end }) => {
    const path = `/stations/${segment(station)}/rain`;
    const body = get(source, contractVersion, path, { from: start, until: end });
    return {
      amount: scalar(body, 'observed', 'rain'),
      snow: scalar(body, 'observed-snow', 'depth'),
      nextAmount: scalar(body, 'forecast', 'rain'),
      nextSnow: scalar(body, 'forecast-snow', 'depth'),
    };
  };
}

export function revisedClient(source: Provider, contractVersion: string): Client {
  return ({ station, start, end }) => {
    const query = { site: station, begin: start, finish: end };
    return { amount: scalar(get(source, contractVersion, '/hourly', query), 'observed', 'depth') };
  };
}
