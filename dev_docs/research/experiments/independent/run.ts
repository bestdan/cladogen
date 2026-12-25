// Runs one frozen, checked case set against the frozen runtime and prints the comparison as JSON.
//   node --no-warnings dev_docs/research/experiments/independent/run.ts <inputs> <keys> <second keys> <manifest>
// It refuses unless the checker passes, the manifest lists every file and the authoring packet as they
// are now, and src is the frozen tree.
// Exits 0 if every scored read matched its key, 1 if any did not, and 2 if it refused to run.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type * as Library from '../../../../src';
import {
  body,
  type Case,
  check,
  type Checked,
  differences,
  type Expectation,
  type Field,
  leaves,
  manifestLine,
  packet,
  type Published,
  type Read,
  type Result,
  timeline,
} from './check.ts';

// `git rev-parse HEAD:src` at 8d62df7512e084f73ce590e41e9863323719970d. That tree calls the contract
// version `revision`, which this runner no longer does, so a new evaluation must freeze a later one.
export const frozen = 'e6fd4483bcad204c654e929fc64e3d87d98d26e9';

// The hash git would give this directory, from the files themselves. Asking git would miss an
// uncommitted edit or an untracked file.
export function treeHash(dir: string): string {
  const object = (type: string, content: Buffer) =>
    createHash('sha1').update(`${type} ${content.length}\0`).update(content).digest();
  const hash = (at: string): Buffer => {
    const entries = readdirSync(at, { withFileTypes: true }).map(entry => ({
      name: entry.name,
      path: join(at, entry.name),
      folder: entry.isDirectory(),
    }));
    // Git sorts by bytes, with a folder's name read as if it ended in a slash.
    const order = (e: typeof entries[0]) => Buffer.from(e.name + (e.folder ? '/' : ''));
    entries.sort((a, b) => Buffer.compare(order(a), order(b)));
    const rows = entries.flatMap(({ name, path, folder }) => {
      const mode = folder ? '40000' : statSync(path).mode & 0o111 ? '100755' : '100644';
      return [
        Buffer.from(`${mode} ${name}\0`),
        folder ? hash(path) : object('blob', readFileSync(path)),
      ];
    });
    return object('tree', Buffer.concat(rows));
  };
  return hash(dir).toString('hex');
}

type Files = { path: string; content: Buffer }[];

// The files are read once, so what was hashed is what runs.
export function prepare(
  files: Files,
  manifest: string,
  src: string,
  expected = frozen,
): { reasons: string[]; checked: Checked } {
  const [inputs, keys, second] = files.map(f => String(f.content));
  const checked = check({ inputs, keys, second });
  const lines = manifest.split(/\r?\n/);
  const reasons: string[] = [];
  if (second === undefined) reasons.push('the second keys are missing');
  if (checked.problems.length) reasons.push('the checker reports problems');
  files.forEach(({ path, content }, i) => {
    if (!lines.includes(manifestLine(path, content))) {
      reasons.push(
        ['inputs', 'keys', 'second keys', 'packet rules'][i] + ' differ from the manifest',
      );
    }
  });
  if (treeHash(src) !== expected) reasons.push('src is not the frozen tree');
  return { reasons, checked };
}

// `dispatched` is what the provider saw, not what the error claims.
export type Seen =
  | Result
  | { outcome: 'exception'; name: string; dispatched: boolean };

export type Verdict =
  | 'match'
  | 'disputed'
  | 'wrong acceptance'
  | 'unsupported acceptance'
  | 'unnecessary refusal'
  | 'wrong reason'
  | 'dispatched refusal'
  | 'unexpected exception';

export function classify(key: Expectation, seen: Seen): { verdict: Verdict; fields: Field[] } {
  const open = key.disputed?.fields ?? [];
  const found: Field[] = seen.outcome === 'exception' ? ['outcome'] : differences(key, seen);
  const fields = open.includes('outcome') ? [] : found.filter(field => !open.includes(field));
  const verdict = (): Verdict => {
    if (!fields.length) return found.length || open.includes('outcome') ? 'disputed' : 'match';
    if (seen.outcome === 'accept') {
      return key.outcome === 'accept' ? 'wrong acceptance' : 'unsupported acceptance';
    }
    const mayDispatch = key.outcome === 'accept'
      || (key.outcome === 'refuse' && key.dispatched) || open.includes('dispatched');
    // This outranks the reason, because a request went out that the evidence did not support.
    if (!mayDispatch && seen.outcome !== 'miss' && seen.dispatched) return 'dispatched refusal';
    if (seen.outcome === 'exception') return 'unexpected exception';
    return key.outcome === 'accept' ? 'unnecessary refusal' : 'wrong reason';
  };
  return { verdict: verdict(), fields };
}

// Reads one starting state in order against one session and reports what a caller could observe.
export function observe(library: typeof Library, c: Case, start: string): Map<string, Seen> {
  const { installed } = c.starts.find(s => s.name === start)!;
  // A session has no way to be handed a mapping except through its proposer. It proposes one output
  // at a time, so narrow the installed mapping to the outputs it asks about.
  const client = !installed ? library.session() : library.session((caller, doc, prior) => {
    if (doc.info.title !== installed.provider || doc.info.version !== installed.contractVersion) {
      return library.propose(caller, doc, prior);
    }
    const asked = caller.outputs.map(o => o.name);
    const outputs = installed.outputs.filter(o => asked.includes(o.name));
    return structuredClone({ ...installed, outputs }) as typeof installed;
  });

  const once = (read: Read, live: Map<string, Published>): Seen => {
    const { document } = live.get(read.provider)!;
    const { inputs, ...wanted } = structuredClone(c.requirements[read.requirement]);
    const caller: Library.Requirement = {
      ...wanted,
      allowedProviders: [...read.allowedProviders],
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([role, i]) => [role, { ...i, value: read.inputs[role] }]),
      ),
    };
    const sent: Library.Request[] = [];
    const source: Library.Provider = {
      discover() {
        if (read.reply?.fault === 'discover') throw Error('discovery fault from the case');
        return structuredClone(document);
      },
      dispatch(request) {
        sent.push({ ...request, query: { ...request.query } });
        if (read.reply?.fault === 'dispatch') throw Error('dispatch fault from the case');
        // The body goes out even when the contract version has moved on, so accepting it would show.
        const { contractVersion = document.info.version } = read.reply ?? {};
        return {
          contractVersion: contractVersion ?? undefined,
          body: structuredClone(body(read, live)),
        };
      },
    };
    let values: Record<string, number | null>;
    try {
      const decoded = read.catalog
        ? lookUp(library, document, read, caller, source)
        : client.read(read.provider, source, caller);
      if (!decoded) return { outcome: 'miss' };
      values = decoded;
    } catch (error) {
      const dispatched = sent.length > 0;
      if (!(error instanceof library.ReadError)) {
        return { outcome: 'exception', name: (error as Error)?.name ?? 'unknown', dispatched };
      }
      const { code, stage, target = null } = error;
      return { outcome: 'refuse', code, stage, target, dispatched };
    }
    const reply = leaves(body(read, live));
    const outputs = Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, {
        // Every value in a reply is distinct, so this is the path the runtime read. An empty path
        // means the value came from somewhere else.
        path: reply.find(l => isDeepStrictEqual(l.value, value))?.path ?? [],
        value,
      }]),
    );
    // Anything but exactly one request is a wrong request.
    const request = (sent.length === 1 ? sent[0] : sent) as Library.Request;
    return { outcome: 'accept', request, outputs };
  };
  return new Map(timeline(c, start).map(({ read, live }) => [read.id, once(read, live)]));
}

// Session reads never consult a catalog, so a host does it outside the session, with no history.
function lookUp(
  library: typeof Library,
  document: Library.Publication,
  read: Read,
  caller: Library.Requirement,
  source: Library.Provider,
) {
  const answer = library.catalog(document, read.catalog!)(library.symbolic(caller));
  if (!answer) return null;
  const checked = library.validate(caller, document, new Map(), answer.binding, answer.facts);
  const reply = source.dispatch({
    ...checked.request,
    provider: read.provider,
    expectedContractVersion: document.info.version,
  });
  return checked.decode(reply.body);
}

// Whether the session is still in the state its key assumes. A disputed read that went as predicted
// is. A disputed target, or a dispute over which step before dispatch refused, teaches it nothing.
function onTrack(verdict: Verdict, key: Expectation, seen: Seen) {
  if (verdict !== 'disputed') return verdict === 'match';
  if (seen.outcome === 'exception') return false;
  const early = key.outcome === 'refuse' && seen.outcome === 'refuse'
    && [key.stage, seen.stage].every(s => s === 'propose' || s === 'validate');
  return differences(key, seen).every(field => field === 'target' || (field === 'stage' && early));
}

export function run(library: typeof Library, { cases, keys }: Checked) {
  const seen = new Map<string, Map<string, Seen>>();
  const strayed = new Set<string>();
  const summary: Partial<Record<Verdict, number>> = {};
  // Keys can be in any order, but a read must be judged after the ones before it.
  const ordered = [...cases].flatMap(([id, c]) =>
    c.starts.flatMap(({ name }) => {
      seen.set(id + ' ' + name, observe(library, c, name));
      return timeline(c, name).map(({ read }) =>
        keys.find(k => k.case === id && k.start === name && k.read === read.id)!
      );
    })
  );
  const reads = ordered.map(key => {
    const state = key.case + ' ' + key.start;
    const observed = seen.get(state)!.get(key.read)!;
    const { verdict, fields } = classify(key, observed);
    summary[verdict] = (summary[verdict] ?? 0) + 1;
    // One mistake can change what the session learned, so later reads are not separate evidence.
    const afterMismatch = strayed.has(state);
    if (!onTrack(verdict, key, observed)) strayed.add(state);
    const { case: id, start, read, evidence, disputed, ...expected } = key;
    return {
      case: id,
      start,
      read,
      verdict,
      fields,
      afterMismatch,
      ...(verdict !== 'match' && { expected, observed, evidence, disputed }),
    };
  });
  return { summary, reads };
}

async function main() {
  const [manifest, ...paths] = process.argv.slice(2).reverse();
  if (paths.length !== 3) throw Error('usage: run.ts <inputs> <keys> <second keys> <manifest>');
  const src = resolve(process.argv[1], '../../../../../src');
  const beside = (name: string) => resolve(process.argv[1], '..', name);
  const load = (path: string) => ({ path, content: readFileSync(path) });
  const files = [...paths.reverse(), beside(packet)].map(load);
  const lines = readFileSync(manifest, 'utf8');
  const { reasons, checked } = prepare(files, lines, src);
  if (reasons.length) throw Error('Refused to run: ' + reasons.join(', '));
  // Node needs the extension that the library's own imports leave out.
  registerHooks({
    resolve: (name, context, next) =>
      next(/^\.\.?\//.test(name) && !name.endsWith('.ts') ? name + '.ts' : name, context),
  });
  const library: typeof Library = await import(pathToFileURL(join(src, 'index.ts')).href);
  const result = run(library, checked);
  const hashes = (all: Files) => all.map(({ path, content }) => manifestLine(path, content));
  const tools = hashes(['check.ts', 'run.ts'].map(beside).map(load));
  console.log(JSON.stringify({ srcTree: frozen, files: hashes(files), tools, ...result }, null, 2));
  const unscored = ['match', 'disputed'];
  process.exitCode = Object.keys(result.summary).every(v => unscored.includes(v)) ? 0 : 1;
}

if (/[\\/]independent[\\/]run\.ts$/.test(process.argv[1] ?? '')) {
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
