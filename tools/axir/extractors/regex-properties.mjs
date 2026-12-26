// Regenerate with a Node runtime using Unicode 17 and the two UCD alias files.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ucdDirectory = process.argv[2];
if (!ucdDirectory || process.versions.unicode !== '17.0') {
  throw new Error(
    'Use Unicode 17 Node: node regex-properties.mjs <UCD directory>'
  );
}

function readAliases(name) {
  const text = readFileSync(join(ucdDirectory, `${name}.txt`), 'utf8');
  if (!text.startsWith(`# ${name}-17.0.0.txt`)) {
    throw new Error(`Expected Unicode 17.0.0 ${name}.txt`);
  }
  return text
    .split('\n')
    .map((line) => line.split('#')[0].trim())
    .filter(Boolean)
    .map((line) => line.split(';').map((field) => field.trim()));
}

function codePoints(first, last) {
  let text = '';
  for (let code = first; code <= last; code++) {
    text += String.fromCodePoint(code);
  }
  return { first, text, width: first >= 0x10000 ? 2 : 1 };
}

// Each segment has a fixed width. Split the surrogate blocks so that adjacent
// surrogate code points never accidentally form a pair.
const segments = [
  codePoints(0, 0xdbff),
  codePoints(0xdc00, 0xffff),
  codePoints(0x10000, 0x10ffff),
];
const aliases = new Map();
const ranges = new Map();
const ids = new Map();

function propertyPattern(name) {
  try {
    return new RegExp(`\\p{${name}}+`, 'gu');
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function record(names) {
  // V8 also checks which exact spellings ECMAScript permits from the UCD.
  const supported = names.filter(propertyPattern);
  if (supported.length === 0) return;
  const pattern = propertyPattern(supported[0]);
  const intervals = [];
  for (const { first, text, width } of segments) {
    for (const match of text.matchAll(pattern)) {
      const start = first + match.index / width;
      const end = start + match[0].length / width - 1;
      const previous = intervals.at(-1);
      if (previous && previous[1] + 1 === start) previous[1] = end;
      else intervals.push([start, end]);
    }
  }
  // Keep equal sets shared. Store range lists as strings so runtimes can
  // decode only the selected property's intervals.
  const encoded = JSON.stringify(intervals);
  let id = ids.get(encoded);
  if (id === undefined) {
    id = supported[0];
    ranges.set(id, encoded);
    ids.set(encoded, id);
  }
  for (const name of supported) aliases.set(name, id);
}

for (const names of readAliases('PropertyAliases')) record(names);
for (const name of ['ASCII', 'Any', 'Assigned']) record([name]);
for (const [property, ...values] of readAliases('PropertyValueAliases')) {
  if (property === 'gc') {
    record([
      ...values,
      ...values.flatMap((value) => [
        `gc=${value}`,
        `General_Category=${value}`,
      ]),
    ]);
  }
  if (property === 'sc') {
    record(values.flatMap((value) => [`sc=${value}`, `Script=${value}`]));
    record(
      values.flatMap((value) => [`scx=${value}`, `Script_Extensions=${value}`])
    );
  }
}

for (const [name, entries] of [
  ['aliases', aliases],
  ['ranges', ranges],
]) {
  const sorted = Object.fromEntries(
    [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
  const file = new URL(
    `../../../ir/axcore/data/regex-property-${name}.json`,
    import.meta.url
  );
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}
