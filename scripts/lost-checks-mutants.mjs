// The mutants of src, for lost-checks.mjs. That loads this only to compare, because a plan has no packages.
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { isSource, isTypeScript } from './lost-checks-versions.mjs';

// Where src writes the wording of a message. Hosts read the code, stage and target of an error, but its words
// are for people and may change. A string is wording if it is the value of a parameter, a variable or a
// property called reason, message or action, or the message given to an error.
function findWording(files) {
  const isWording = name => /^(reason|message|actions?)$/.test(name?.getText?.() ?? name ?? '');
  const isError = node => /Error$/.test(node?.getText() ?? '');
  const places = new Map(); // The function's name, in a file or in any, to the place of its parameter.
  const visit = (node, see) => {
    see(node);
    ts.forEachChild(node, child => visit(child, see));
  };
  for (const [path, source] of files) {
    visit(source, node => {
      const at = ts.isFunctionLike(node) ? node.parameters.findIndex(p => isWording(p.name)) : -1;
      if (at < 0) return;
      const name = ts.isConstructorDeclaration(node)
        ? node.parent.name
        : node.name ?? node.parent.name;
      if (!name) return;
      places.set(`${path} ${name.getText()}`, at);
      places.set(name.getText(), at);
    });
  }
  return new Map([...files].map(([path, source]) => {
    const spans = [];
    const add = node => node && spans.push([node.getStart(), node.getEnd()]);
    visit(source, node => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const name = node.expression.getText();
        const derived = node.expression.kind === ts.SyntaxKind.SuperKeyword
          && ts.findAncestor(node, ts.isClassLike)?.heritageClauses?.some(c => isError(c.types[0]));
        const at = places.get(`${path} ${name}`) ?? places.get(name)
          ?? (derived || isError(node.expression) ? 0 : -1);
        add(node.arguments?.[at]);
      } else if (
        (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && isWording(node.name)
      ) add(node.initializer);
    });
    return [path, spans];
  }));
}

// Stryker makes the mutants, all in one copy of src with a switch for each. Nothing else of it is used.
export async function makeMutants({ dir, paths }) {
  const silent = new Proxy(
    {},
    { get: (_, name) => String(name).startsWith('is') ? () => false : () => {} },
  );
  const sources = paths.filter(p => isSource(p) && isTypeScript(p)).sort().map(name => ({
    name,
    content: readFileSync(join(dir, name), 'utf8'),
    mutate: true,
  }));
  const parsed = new Map(sources.map(({ name, content }) => [
    name,
    ts.createSourceFile(name, content, ts.ScriptTarget.ES2022, true),
  ]));
  const wording = findWording(parsed);
  const { files, mutants } = await new Instrumenter(silent)
    .instrument(sources, { ignorers: [], excludedMutations: [], plugins: null });
  const short = text => {
    const line = text.replace(/\s+/g, ' ');
    return line.length > 80 ? line.slice(0, 77) + '...' : line;
  };
  return {
    code: new Map(files.map(({ name, content }) => [name, countOnlyWhenAsked(content)])),
    mutants: mutants.flatMap(({ id, fileName: file, mutatorName: kind, replacement, location }) => {
      const source = parsed.get(file);
      const [from, to] = [location.start, location.end].map(({ line, column }) =>
        source.getPositionOfLineAndCharacter(line, column)
      );
      const words = kind === 'StringLiteral'
        && wording.get(file).some(([start, end]) => start <= from && to <= end);
      const line = location.start.line + 1;
      const change = {
        file,
        line,
        from: short(source.text.slice(from, to)),
        to: short(replacement),
      };
      return words ? [] : [{ id: String(id), ...change }];
    }),
  };
}

// The mutated code counts every mutant that it reaches, which makes the slowest tests many times slower. Only the
// runs with no mutant need the counts.
function countOnlyWhenAsked(code) {
  const start = 'function cover() {';
  if (!code.includes('stryCov_')) return code; // It has no mutants.
  if (code.split(start).length !== 2) throw Error('Stryker no longer counts as this check expects');
  return code.replace(start, start + ' if (!ns.counting) return;');
}
