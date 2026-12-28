// Finds the tests that a pull request adds or changes, for test-review.mjs. It reads their code and runs none.
import { Buffer } from 'node:buffer';
import ts from 'typescript';

// Stands for the tests of a file in which this finds none, such as one where another file starts them.
const everyTest = '(every test in the file)';

// `it.each(table)` alone gives a function, so only the call that gives a name and a body counts.
const isCallOf = names => node => {
  if (!ts.isCallExpression(node) || node.arguments.length < 2) return false;
  let from = node.expression;
  while (from.expression ?? from.tag) from = from.expression ?? from.tag;
  return ts.isIdentifier(from) && names.includes(from.text);
};
const isTest = isCallOf(['it', 'test', 'fit', 'xit', 'xtest']);
const isDescribe = isCallOf(['describe', 'fdescribe', 'xdescribe']);

function find(node, keep, omit = []) {
  const found = [];
  const visit = n => {
    if (omit.includes(n)) return;
    if (keep(n)) found.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

// The code of a node and the names that it uses, without the nodes in `omit`. It can give too many names, because
// a local name can hide an outer one.
function part(node, omit = [], declares = undefined) {
  const start = node.getStart();
  let code = node.getText();
  for (const { pos, end } of [...omit].sort((a, b) => b.pos - a.pos)) {
    code = code.slice(0, pos - start) + '_' + code.slice(end - start);
  }
  const uses = find(node, ts.isIdentifier, omit).filter(name => {
    const { parent } = name;
    if (ts.isBindingElement(parent)) return parent.propertyName !== name;
    const isKey = ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)
      || ts.isPropertySignature(parent);
    return !isKey || parent.name !== name;
  }).map(name => name.text);
  return { code, uses, declares };
}

const namedStatements = [
  ts.isFunctionDeclaration,
  ts.isClassDeclaration,
  ts.isEnumDeclaration,
  ts.isInterfaceDeclaration,
  ts.isTypeAliasDeclaration,
];
const declared = name =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap(e => ts.isBindingElement(e) ? declared(e.name) : []);

// The parts of a statement beside a test. A part that declares names counts only for the code that uses one.
function partsBeside(statement) {
  if (ts.isImportDeclaration(statement) && statement.importClause) {
    const { name, namedBindings: bindings } = statement.importClause;
    return [name && statement.importClause, ...(bindings?.elements ?? [bindings])]
      .filter(Boolean).map(binding => ({
        code: `import ${
          (binding === statement.importClause ? name : binding).getText()
        } from ${statement.moduleSpecifier.getText()}`,
        uses: [],
        declares: [binding.name.text],
      }));
  }
  if (ts.isVariableStatement(statement)) {
    const names = statement.declarationList.declarations.flatMap(d => declared(d.name));
    return [part(statement, [], names)];
  }
  if (namedStatements.some(is => is(statement))) {
    return [part(statement, [], [statement.name?.text])];
  }
  // Another test, or a group of them, says nothing about this one.
  return find(statement, isTest).length ? [] : [part(statement)];
}

// Each test in the file, with a key that changes when something that it runs or reads does. Its name is not in the
// key, so a test that only changed its name keeps it.
function testsIn({ tests, contentsReadBy }, file) {
  const code = Buffer.from(tests.get(file).get(file), 'latin1').toString('utf8');
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true);
  const found = find(source, isTest).map(test => {
    const titles = [];
    const parts = [];
    let omit = [];
    // From the test outwards, through each list of statements that it is in.
    for (let node = test; node !== source; node = node.parent) {
      if (node === test || isDescribe(node)) {
        titles.unshift(node.arguments[0]);
        omit.push(node.arguments[0]);
      }
      const beside = node.parent.statements;
      if (!beside) continue;
      parts.push(part(node, omit));
      parts.push(...beside.filter(other => other !== node).flatMap(partsBeside));
      omit = [node.parent];
    }
    const used = new Set(parts.filter(p => !p.declares));
    for (const { uses } of used) {
      for (const p of parts) if (p.declares?.some(name => uses.includes(name))) used.add(p);
    }
    const runs = parts.filter(p => used.has(p)).map(p => p.code);
    const reads = [...contentsReadBy(file, runs.join('\n'))];
    const name = titles.map(t => ts.isStringLiteralLike(t) ? t.text : t.getText()).join(' ');
    return { file, name, titles, key: JSON.stringify([runs, reads]) };
  });
  if (found.length) return found;
  return [{ file, name: everyTest, titles: [], key: JSON.stringify([...tests.get(file)]) }];
}

// The tests in the changed files that no old test in those files is the same as.
export function newAndChangedTests({ old, now }, changed) {
  const left = new Map();
  for (const { key } of changed.old.flatMap(file => testsIn(old, file))) {
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  return changed.now.flatMap(file => testsIn(now, file)).filter(({ key }) => {
    const count = left.get(key) ?? 0;
    if (count) left.set(key, count - 1);
    return !count;
  }).map(({ file, name }) => ({ file, name }));
}

// Whether the file has a test that can run under this name, or that newAndChangedTests gives
// this name. A table fills in the parts of a name such as %s.
export function hasTest(version, { file, name }) {
  if (!version.tests.has(file)) return false;
  return testsIn(version, file).some(test => {
    if (test.name === name) return true;
    const pattern = test.titles.map(title =>
      ts.isStringLiteralLike(title)
        ? title.text.split(/%[a-zA-Z#$]|\$[\w.#]+/).map(RegExp.escape).join('.*')
        : '.*'
    );
    return RegExp(`^${pattern.join(' ')}$`, 's').test(name);
  });
}
