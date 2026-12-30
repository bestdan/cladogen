// Reads dev_docs/promises.md, the promises that only the owner can drop. test-integrity.mjs checks that a planted bug
// stands behind each one, and test-review.mjs finds which ones a pull request changes.
export const promisesFile = 'dev_docs/promises.md';

const oneLine = text => text.replace(/\s+/g, ' ').trim();
// Only the letters and digits, so that new line breaks, punctuation or emphasis do not make other words.
const words = text => ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;

// Each promise by its ID, with its text and the names of its planted bugs, and what is wrong with the form of the file.
export function readPromises(markdown) {
  const promises = new Map();
  const problems = [];
  if (markdown === undefined) {
    return { intro: '', promises, problems: [`there is no file ${promisesFile}`] };
  }
  const [intro, ...sections] = markdown.replaceAll('\r', '').split(/^## /m);
  for (const section of sections) {
    const [id] = section.split('\n', 1);
    const [text, list, ...more] = section.slice(id.length).split(/^Planted bugs:$/m);
    const bugs = (list ?? '').split(/^- /m).map(oneLine);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push(`"${id}" is not a short ID`);
    if (promises.has(id)) problems.push(`${id}: another entry has this ID`);
    if (words(text).trim() === '') problems.push(`${id}: it says nothing`);
    // Words after the list become part of its last name, and then no planted bug has it.
    if (more.length || bugs.shift() !== '') {
      problems.push(`${id}: it must end with one list of planted bugs`);
    }
    if (!bugs.length) problems.push(`${id}: it names no planted bug`);
    promises.set(id, { text: oneLine(text), bugs });
  }
  if (!promises.size) problems.push('it lists no promise');
  return { intro, promises, problems };
}

// What keeps a planted bug from standing behind each promise.
export function brokenLinks(markdown, plantedBugs) {
  const { promises, problems } = readPromises(markdown);
  const names = new Set(plantedBugs.flatMap(({ bugs }) => bugs.map(([name]) => name)));
  return [
    ...problems,
    ...[...promises].flatMap(([id, { bugs }]) =>
      bugs.filter(bug => !names.has(bug)).map(bug => `${id}: there is no planted bug "${bug}"`)
    ),
  ];
}

// One question for the owner for each entry that differs. A new line break alone is no difference.
export function ownerQuestions(before, after) {
  const ids = new Set([...before.promises.keys(), ...after.promises.keys()]);
  return [...ids].flatMap(id => {
    const old = before.promises.get(id)?.text;
    const now = after.promises.get(id)?.text;
    if (old === now) return [];
    if (now === undefined) return [{ id, question: `Should Cladogen stop promising "${old}"?` }];
    if (old === undefined) return [{ id, question: `Should Cladogen start promising "${now}"?` }];
    return [{
      id,
      question: `Should Cladogen change a promise from "${old}" to "${now}"?`,
    }];
  });
}

// Why a pull request that breaks this promise has not changed its entry, or nothing if it has. `base` is the base branch
// as it is now, `before` is where the pull request started, and `others` are its other documents that say what holds today.
export function whyNotChanged(id, { base, before, after, others }) {
  const old = before.promises.get(id)?.text;
  if (old === undefined || words(old) !== words(base.promises.get(id).text)) {
    return 'its entry changed on the base branch. Update this branch from there first';
  }
  const now = after.promises.get(id)?.text;
  if (now !== undefined && words(now) === words(old)) return 'its entry still says the same';
  const elsewhere = [
    after.intro,
    ...[...after.promises].filter(([other]) => other !== id).map(([, { text }]) => text),
    ...others,
  ];
  if (elsewhere.some(text => words(text).includes(words(old)))) {
    return 'its words are gone from its entry, but still stand elsewhere in the documents';
  }
}
