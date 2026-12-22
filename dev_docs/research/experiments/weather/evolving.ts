import type { Publication } from '../../../../src/contract';
import { original } from './client/installed';
import { ordinary, revised } from './publications';

// One contract a provider may publish. The revision spells out every choice, so two contracts
// share a revision only if they are identical, and a provider can return to an earlier one.
export type Contract = {
  moved: boolean;
  title: 'Precipitation amount' | 'Gauge catch' | 'Reworded';
  ids: 'kept' | 'replaced' | 'none' | 'swapped';
  version: '1' | '2';
  extra: 'none' | 'forecast' | 'twin' | 'inches' | 'broken';
  release: 1 | 2;
};

const movedB = structuredClone(ordinary);
movedB.paths['/totals/{sensor}'].get.parameters[1].name = 'after';

const bases = { A: [original, revised], B: [ordinary, movedB] };
export type Name = keyof typeof bases;

export function evolve(name: Name, contract: Contract): Publication {
  const { moved, title, ids, version, extra } = contract;
  const doc = structuredClone(bases[name][Number(moved)]);
  doc.info.version = Object.values(contract).join('/');
  const [{ get }] = Object.values(doc.paths);
  const { properties } = get.responses['200'].content['application/json'].schema;
  const { observed } = properties;
  if (observed.type !== 'object') throw Error('fixture');
  const [[field, leaf]] = Object.entries(observed.properties);
  if (leaf.type !== 'number') throw Error('fixture');

  leaf.title = title;
  if (ids === 'none') delete leaf['x-identity'];
  else leaf['x-identity'] = { id: ids === 'replaced' ? 'second' : 'first', version };
  if (ids === 'swapped') {
    const [start, end] = get.parameters.filter(p => p.schema.format);
    [start['x-identity'], end['x-identity']] = [end['x-identity'], start['x-identity']];
  }

  // Another measure under the same label: in its own scope, beside this one, or in another unit.
  const sibling = {
    ...leaf,
    'x-identity': { id: ids === 'replaced' ? 'first' : 'second', version: '1' },
  };
  if (extra === 'forecast') {
    properties.forecast = {
      type: 'object',
      properties: { outlook: { ...sibling, 'x-scope': 'Forecast' } },
    };
  }
  if (extra === 'twin') observed.properties = { twin: sibling, [field]: leaf };
  if (extra === 'inches') {
    observed.properties.inches = {
      ...sibling,
      description: 'Unit: in',
      'x-identity': { id: 'inches', version: '1' },
    };
  }
  // The library does not validate structure, so this surfaces as an unexpected exception.
  if (extra === 'broken') Reflect.set(observed.properties, 'broken', null);
  return doc;
}
