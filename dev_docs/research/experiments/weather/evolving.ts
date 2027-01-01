import type { OutputSchema, Parameter, Publication, TextSchema } from '../../../../src/contract';
import { original } from './client/installed';
import { ordinary, revised } from './publications';

// One contract a provider may publish. The contract version spells out every choice, so two contracts
// share one only if they are identical, and a provider can return to an earlier one.
export type Contract = {
  moved: boolean;
  title: 'Precipitation amount' | 'Gauge catch' | 'Reworded';
  // Which of the two measurements records an earlier label.
  history?: 'none' | 'own' | 'twin' | 'both';
  ids: 'kept' | 'replaced' | 'none' | 'swapped';
  version: '1' | '2';
  extra: 'none' | 'forecast' | 'undeclared' | 'twin' | 'inches' | 'clutter';
  // How every output states its unit and type.
  form: 'plain' | 'prose' | 'integer' | 'optional' | 'either';
  // What the publisher says it removed: the operation, or the output of that kind.
  notice: 'none' | 'operation' | 'Observed' | 'Forecast' | 'undeclared' | 'inches' | 'correction';
  // Whether the operation is really gone, if the notice names it. If not, whether the main output is.
  dropped: boolean;
  // Whether the inputs become optional, or the operation gains an optional parameter that no input
  // names, or one that shares an input's label.
  inputs: 'required' | 'relaxed' | 'added' | 'rival';
  // Whether text beside the amount says how it was corrected, and what that text lists: the one
  // value, a second one too, only the second, or nothing. Or another text has its label, alone or
  // beside it.
  correction: 'none' | 'listed' | 'grown' | 'narrowed' | 'open' | 'another' | 'twin';
  // Whether a list beside the amount has its label: a list of amounts, one that may be null, a list
  // of rows that also have the text, a list whose amounts share its ID, or a series: rows with an hour,
  // whose amounts have an ID of their own.
  list: 'none' | 'amounts' | 'optional' | 'rows' | 'shared' | 'series';
  // Whether the document points to shared definitions with `$ref`: one for the path, for each parameter and
  // for every schema in both, or one for each value and parameter, with its own label beside the `$ref`. A
  // value has its own scope and ID there too.
  shared: 'none' | 'all' | 'beside';
  release: 1 | 2;
};

const movedB = structuredClone(ordinary);
movedB.paths['/totals/{sensor}'].get.parameters[1].name = 'after';

const bases = { A: [original, revised], B: [ordinary, movedB] };
export type Name = keyof typeof bases;

type Facts = Pick<OutputSchema, 'title' | 'x-scope' | 'x-identity' | 'x-earlier-labels'>;
function output(facts: Facts, unit: string, form: Contract['form']): OutputSchema {
  const description = 'Total since the last reading, or nothing if the gauge was off.';
  switch (form) {
    case 'prose':
      return { ...facts, type: 'number', description, 'x-unit': unit };
    case 'integer':
      return { ...facts, type: 'integer', 'x-unit': unit };
    case 'optional':
      return { ...facts, type: ['number', 'null'], description, 'x-unit': unit };
    case 'either':
      return {
        ...facts,
        description,
        anyOf: [{ type: 'number', 'x-unit': unit }, { type: 'null' }],
      };
    default:
      return { ...facts, type: 'number', description: 'Unit: ' + unit };
  }
}

function corrections({ moved, ids, correction }: Contract): Record<string, TextSchema> {
  const text = (id: string, values: object) => ({
    type: 'string',
    title: 'Precipitation correction',
    'x-scope': 'Observed',
    ...(ids !== 'none' && { 'x-identity': { id, version: '1' } }),
    ...values,
  } as TextSchema);
  const lists = {
    listed: { const: 'as_measured' },
    grown: { enum: ['as_measured', 'wind_corrected'] },
    narrowed: { enum: ['wind_corrected'] },
    open: {},
    twin: { enum: ['as_measured'] },
  };
  const own = correction !== 'none' && correction !== 'another'
    && { [moved ? 'method' : 'correction']: text('correction', lists[correction]) };
  // Its own word shows which of the two a value came from.
  const other = (correction === 'another' || correction === 'twin')
    && { basis: text('basis', { enum: ['as_reported'] }) };
  return { ...other, ...own };
}

function hours({ moved, list }: Contract, amount: OutputSchema, text: TextSchema) {
  const { 'x-identity': identity, ...unidentified } = amount;
  const { 'x-identity': __, ...correction } = text;
  const amounts = { type: 'array', items: unidentified };
  const { title, 'x-scope': scope } = amount;
  const lists = {
    amounts,
    optional: { title, 'x-scope': scope, anyOf: [amounts, { type: 'null' }] },
    rows: {
      type: 'array',
      items: { type: 'object', properties: { depth: unidentified, correction } },
    },
    shared: { type: 'array', items: amount },
    series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          hour: { title: 'Hour', type: 'integer', 'x-unit': 'h' },
          depth: {
            ...unidentified,
            ...(identity && { 'x-identity': { id: 'hourly', version: identity.version } }),
          },
        },
      },
    },
  };
  if (list === 'none') return {};
  // A series that moves leaves another measure in its old place.
  const snow = { ...unidentified, title: 'Snowfall', 'x-earlier-labels': undefined };
  const { hour } = lists.series.items.properties;
  const other = { type: 'array', items: { type: 'object', properties: { hour, depth: snow } } };
  return moved && list === 'series'
    ? { hours: other, hourly: lists.series }
    : { hours: lists[list] };
}

// Moves the path, its parameters and their schemas, and the schemas of the reply into shared definitions.
// Two schemas that are the same share one.
type Shared = { components?: Record<string, Record<string, object>> };
type Schema = Record<string, unknown>;
function share(doc: Publication & Shared, how: 'all' | 'beside') {
  const schemas: Record<string, Schema> = {};
  const names = new Map<string, string>();
  function define(schema: Schema) {
    const written = JSON.stringify(schema);
    const name = names.get(written) ?? `Shared${names.size + 1}`;
    names.set(written, name);
    schemas[name] = schema;
    return { $ref: `#/components/schemas/${name}` };
  }
  function move(schema: Schema): Schema {
    const { properties, items, anyOf } = schema as {
      properties?: Schema;
      items?: Schema;
      anyOf?: Schema[];
    };
    const inner: Schema = {
      ...schema,
      ...(properties && {
        properties: Object.fromEntries(
          Object.entries(properties).map(([key, field]) => [key, field && move(field as Schema)]),
        ),
      }),
      ...(items && { items: move(items) }),
      ...(anyOf && { anyOf: anyOf.map(move) }),
    };
    if (how === 'all') return define(inner);
    if (properties || items || anyOf) return inner;
    const {
      title,
      'x-scope': scope,
      'x-identity': identity,
      'x-earlier-labels': history,
      ...definition
    } = inner;
    const own = { title, 'x-scope': scope, 'x-identity': identity, 'x-earlier-labels': history };
    return {
      ...Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)),
      ...define(definition),
    };
  }
  const [[route, item]] = Object.entries(doc.paths);
  const { get } = item;
  const media = get.responses['200'].content['application/json'];
  media.schema = move(media.schema) as never;
  const parameters: Record<string, Schema> = {};
  get.parameters = get.parameters.map(({ description, ...parameter }) => {
    const own = how === 'beside' && { description };
    const schema = how === 'all' ? define(parameter.schema) : parameter.schema;
    parameters[parameter.name] = { ...parameter, ...(!own && { description }), schema };
    return { $ref: `#/components/parameters/${parameter.name}`, ...own } as never;
  });
  doc.components = { schemas, parameters, pathItems: { Main: item } };
  if (how === 'all') doc.paths[route as '/'] = { $ref: '#/components/pathItems/Main' } as never;
}
// The operation that the app wants, wherever it is.
export function wantedOperation(doc: Publication) {
  const [item] = Object.values(doc.paths);
  return (item.get ?? ((doc as Shared).components!.pathItems.Main as typeof item).get);
}

export function evolve(name: Name, contract: Contract): Publication {
  const doc = written(name, contract);
  const { shared } = contract;
  if (shared === 'all' || shared === 'beside') share(doc, shared);
  return doc;
}
function written(name: Name, contract: Contract): Publication {
  const { moved, title, history, ids, version, extra, form, notice, dropped, inputs } = contract;
  const doc = structuredClone(bases[name][Number(moved)]);
  doc.info.version = Object.values(contract).join('/');
  const [{ get }] = Object.values(doc.paths);
  const { properties } = get.responses['200'].content['application/json'].schema;
  const { observed } = properties;
  if (observed.type !== 'object') throw Error('fixture');
  const [[field, leaf]] = Object.entries(observed.properties);
  if (leaf.type === 'object' || leaf.type === 'string') throw Error('fixture');

  const facts: Facts = { title, 'x-scope': leaf['x-scope'] };
  if (history === 'own' || history === 'both') facts['x-earlier-labels'] = ['Precipitation amount'];
  if (ids !== 'none') {
    facts['x-identity'] = { id: ids === 'replaced' ? 'second' : 'first', version };
  }
  const own = output(facts, 'mm', form);
  observed.properties = { [field]: own };
  if (ids === 'swapped') {
    const [start, end] = get.parameters.filter(p => p.schema.format);
    [start['x-identity'], end['x-identity']] = [end['x-identity'], start['x-identity']];
  }

  if (inputs === 'relaxed') {
    for (const parameter of get.parameters) {
      if (parameter.in === 'query') parameter.required = false;
    }
  }
  const [start] = get.parameters.filter(p => p.schema.format);
  const added: Record<string, Parameter[]> = {
    added: [
      { name: 'round', in: 'query', description: 'Rounding', schema: { type: 'string' } },
      // Nor is it of a kind that Cladogen could fill.
      { name: 'trace', in: 'header', schema: { $ref: '#/components/schemas/Other' } } as never,
    ],
    rival: [{ name: 'since', in: 'query', description: start.description, schema: start.schema }],
  };
  // First, so that a proposal that ignores the tie takes it.
  get.parameters.unshift(...added[inputs] ?? []);

  // Another measure under the same label: in its own scope, in none, beside this one, or in another
  // unit.
  const sibling = {
    ...facts,
    'x-identity': { id: ids === 'replaced' ? 'first' : 'second', version: '1' },
  };
  if (extra === 'forecast') {
    properties.forecast = {
      type: 'object',
      properties: { outlook: output({ ...sibling, 'x-scope': 'Forecast' }, 'mm', form) },
    };
  }
  if (extra === 'undeclared') {
    const { 'x-scope': _, ...unscoped } = sibling;
    observed.properties = { undeclared: output(unscoped, 'mm', form), [field]: own };
  }
  if (extra === 'twin') {
    const twin = history === 'twin' || history === 'both'
      ? { ...sibling, title: 'Net rainfall', 'x-earlier-labels': ['Precipitation amount'] }
      : { ...sibling, 'x-earlier-labels': undefined };
    observed.properties = { twin: output(twin, 'mm', form), [field]: own };
  }
  if (extra === 'inches') {
    const inches = { ...facts, 'x-identity': { id: 'inches', version: '1' } };
    observed.properties.inches = output(inches, 'in', form);
  }
  Object.assign(observed.properties, corrections(contract));
  const { basis } = corrections({ ...contract, correction: 'another' });
  // First, so that a proposal that takes it from the list is noticed.
  observed.properties = { ...hours(contract, own, basis) as object, ...observed.properties };
  // Parts that Cladogen does not read, in a published shape it does not model. A read must not notice.
  if (extra === 'clutter') {
    const unlisted = { type: 'object', additionalProperties: { type: 'number' } };
    const reference = { $ref: '#/components/schemas/Other' };
    Object.assign(observed.properties, { unlisted, broken: null });
    Object.assign(doc.paths, { '/clutter': { get: { parameters: [reference] }, post: {} } });
  }

  if (notice === 'operation') {
    const { summary, operationId } = get;
    doc['x-removed'] = [{ labels: [summary], operationIds: [operationId] }];
    if (dropped) {
      const archive = { id: 'archive', version: '1' };
      Object.assign(get, { summary: 'Archive', operationId: 'archive', 'x-identity': archive });
    }
    return doc;
  }
  if (dropped) delete observed.properties[field];
  if (notice === 'correction') {
    get['x-removed'] = [{
      labels: ['Precipitation correction'],
      type: 'string',
      scope: 'Observed',
    }];
  } else if (notice !== 'none') {
    const scope = notice === 'undeclared' ? undefined : notice === 'Forecast' ? notice : 'Observed';
    get['x-removed'] = [{
      labels: ['Precipitation amount', 'Gauge catch'],
      unit: notice === 'inches' ? 'in' : 'mm',
      scope,
    }];
  }
  return doc;
}
