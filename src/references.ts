// Follows a `$ref` to a definition in the same document. It never leaves the document.

export type Json = Record<string, unknown>;

export function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
}
export function text(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}
export function isReference(value: unknown) {
  const node = record(value);
  return node !== undefined && Object.hasOwn(node, '$ref');
}

// Words that say something about a value, and never change what it can be.
const words = [
  'title',
  'summary',
  'description',
  'default',
  'deprecated',
  'readOnly',
  'writeOnly',
  'example',
  'examples',
  '$comment',
  'externalDocs',
  'nullable',
];
// Where these lead depends on more than the layout of the document.
const dynamic = ['$dynamicRef', '$recursiveRef'];

export function limitsReference(node: Json, represented: readonly string[] = []) {
  return isReference(node)
    && Object.keys(node).some(key =>
      key !== '$ref' && !key.startsWith('x-') && !words.includes(key) && !represented.includes(key)
    );
}

// Everything that describes one place, from what is written there to the definition it leads to.
export type Chain = {
  parts: Json[];
  // The parts that limit what is there. OpenAPI 3.0 says to ignore whatever is beside a `$ref`.
  counted: Json[];
  // The definition itself, or what is written there if it is not a reference.
  last: Json;
  // Whether a reference on the way cannot be followed, so that what is there is unknown.
  broken: boolean;
  // Whether something beside a reference could limit what is there.
  limited: boolean;
  // Whether a `$id` changes what a reference inside starts from.
  rebased: boolean;
};

function hasOwnBase(node: unknown) {
  return typeof record(node)?.$id === 'string';
}
function find(doc: unknown, ref: unknown): Json | undefined {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  let node = doc;
  try {
    for (const written of decodeURIComponent(ref.slice(2)).split('/')) {
      const key = written.replace(/~1/g, '/').replace(/~0/g, '~');
      if (node !== doc && hasOwnBase(node)) return undefined;
      if (!node || typeof node !== 'object' || !Object.hasOwn(node, key)) return undefined;
      node = (node as Json)[key];
    }
  } catch {
    return undefined;
  }
  // A schema can also be `true`, which allows every value, or `false`, which allows none.
  if (typeof node === 'boolean') return node ? {} : { enum: [] };
  return record(node);
}

// From 3.1 on, what is beside a `$ref` counts. OpenAPI 3.0 says to ignore it.
export function readsBesideReferences(doc: unknown) {
  return /^3\.[1-9]/.test(text(record(doc)?.openapi) ?? '');
}

// Following gives the same answer wherever a schema is used, so it is done once for each.
export type Follow = (written: Json, rebased?: boolean) => Chain;
export function follower(doc: unknown): Follow {
  const readsBeside = readsBesideReferences(doc);
  const [plain, below] = [new Map<Json, Chain>(), new Map<Json, Chain>()];
  return (written, rebased = false) => {
    const known = rebased ? below : plain;
    const chain = known.get(written) ?? follow(doc, written, rebased, readsBeside);
    known.set(written, chain);
    return chain;
  };
}
function follow(doc: unknown, written: Json, below: boolean, readsBeside: boolean): Chain {
  const parts = [written];
  let [last, broken, limited, rebased] = [written, false, false, below];
  while (isReference(last)) {
    rebased ||= hasOwnBase(last);
    limited ||= limitsReference(last);
    const next = rebased ? undefined : find(doc, last.$ref);
    if (!next || parts.includes(next)) {
      broken = true;
      break;
    }
    parts.push(next);
    last = next;
  }
  broken ||= parts.some(part => dynamic.some(key => Object.hasOwn(part, key)));
  rebased ||= hasOwnBase(last);
  return { parts, counted: readsBeside ? parts : [last], last, broken, limited, rebased };
}
