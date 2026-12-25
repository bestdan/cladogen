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
  extra: 'none' | 'forecast' | 'undeclared' | 'twin' | 'inches' | 'clutter';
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

  // Another measure under the same label: in its own scope, in none, beside this one, or in another
  // unit.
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
  if (extra === 'undeclared') {
    const { 'x-scope': _, ...unscoped } = sibling;
    observed.properties = { undeclared: unscoped, [field]: leaf };
  }
  if (extra === 'twin') observed.properties = { twin: sibling, [field]: leaf };
  if (extra === 'inches') {
    observed.properties.inches = {
      ...sibling,
      description: 'Unit: in',
      'x-identity': { id: 'inches', version: '1' },
    };
  }
  // Parts that Cladogen does not read, in a published shape it does not model. A read that finds its
  // output must not notice. One that finds none is refused because of the reference.
  if (extra === 'clutter') {
    const unlisted = { type: 'object', additionalProperties: { type: 'number' } };
    const reference = { $ref: '#/components/schemas/Other' };
    Object.assign(observed.properties, { unlisted, reference, broken: null });
    Object.assign(doc.paths, { '/clutter': { get: { parameters: [reference] }, post: {} } });
  }
  return doc;
}
