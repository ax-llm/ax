#!/usr/bin/env node
// Writes the input shape of every public agent option, read from the
// TypeScript types, to ir/axcore/data/agent-option-schema.json.
//
// The five generated ports read options from plain maps, so a user can pass
// any shape. This file records what TypeScript accepts (fields, required or
// optional, value types, nested arrays of objects) so that AxIR tooling can
// compare the IR normalizers against it (`axir input-shapes`) and generate
// input variants for differential checks.
//
//   node scripts/axir-option-schema.mjs          # write the schema
//   node scripts/axir-option-schema.mjs --check  # fail if it is stale
//
// Prototype: see docs/AXIR_INPUT_SHAPE_CHECKS.md.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const tsconfigPath = path.join(repoRoot, 'tsconfig.json');
const outPath = path.join(
  repoRoot,
  'ir',
  'axcore',
  'data',
  'agent-option-schema.json'
);

// Public option types to record, keyed by the prefix the parity ledger uses
// (constructor.*, forward.*) so the two inventories line up.
const ROOTS = [
  { prefix: 'constructor', type: 'AxAgentConfig' },
  { prefix: 'forward', type: 'AxAgentForwardOptions' },
];

// Anonymous objects deeper than this are recorded as `any`.
const MAX_DEPTH = 8;

function program() {
  const config = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (config.error)
    throw new Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, '\n')
    );
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, repoRoot);
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
  });
}

function declarationNamed(prog, name) {
  for (const source of prog.getSourceFiles()) {
    if (
      !source.fileName.includes(
        `${path.sep}src${path.sep}ax${path.sep}agent${path.sep}`
      )
    )
      continue;
    for (const statement of source.statements) {
      if (
        (ts.isTypeAliasDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement)) &&
        statement.name?.text === name
      )
        return statement;
    }
  }
  throw new Error(`unable to find TypeScript declaration ${name}`);
}

function relativeDeclarationFile(symbol) {
  const decl = symbol?.declarations?.[0];
  if (!decl) return undefined;
  return path
    .relative(repoRoot, decl.getSourceFile().fileName)
    .split(path.sep)
    .join('/');
}

// Generic helpers name a transformation, not a shape: inline them.
const ANONYMOUS_NAMES = new Set([
  'Array',
  'ReadonlyArray',
  'Object',
  'Function',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
  'Record',
  'NonNullable',
  'Exclude',
  'Extract',
]);

function typeName(type) {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  const name = symbol?.getName();
  if (!name || name.startsWith('__') || ANONYMOUS_NAMES.has(name))
    return undefined;
  return name;
}

// True for class-like objects (services, programs, functions with methods):
// those are passed through as host objects, so their inner shape is not an
// input the IR normalizes.
function isOpaqueObject(type) {
  const symbol = type.getSymbol();
  for (const decl of symbol?.declarations ?? []) {
    if (ts.isClassDeclaration(decl) || ts.isClassExpression(decl)) return true;
    if (
      (ts.isInterfaceDeclaration(decl) || ts.isTypeLiteralNode(decl)) &&
      decl.members.some(
        (member) =>
          ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member)
      )
    )
      return true;
  }
  return false;
}

function shapeOf(checker, type, depth, seen) {
  const flags = type.getFlags();
  if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return { kind: 'any' };
  if (flags & ts.TypeFlags.Never) return { kind: 'never' };
  if (flags & ts.TypeFlags.StringLiteral)
    return { kind: 'enum', values: [type.value] };
  if (flags & ts.TypeFlags.NumberLiteral)
    return { kind: 'enum', values: [type.value] };
  if (flags & ts.TypeFlags.BooleanLiteral)
    return { kind: 'enum', values: [checker.typeToString(type) === 'true'] };
  if (flags & ts.TypeFlags.StringLike) return { kind: 'string' };
  if (flags & ts.TypeFlags.NumberLike) return { kind: 'number' };
  if (flags & ts.TypeFlags.BooleanLike) return { kind: 'boolean' };
  if (flags & ts.TypeFlags.BigIntLike) return { kind: 'number' };
  if (flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void))
    return { kind: 'null' };
  if (flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(type);
    return constraint && constraint !== type
      ? shapeOf(checker, constraint, depth, seen)
      : { kind: 'any' };
  }

  if (type.isUnion()) {
    const parts = type.types.filter(
      (part) =>
        !(part.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Void))
    );
    const shapes = parts.map((part) => shapeOf(checker, part, depth, seen));
    // true | false → boolean; 'a' | 'b' → one enum.
    const enums = shapes.filter((shape) => shape.kind === 'enum');
    const rest = shapes.filter((shape) => shape.kind !== 'enum');
    const values = enums.flatMap((shape) => shape.values);
    const merged = [...rest];
    if (values.length) {
      const bools = values.filter((value) => typeof value === 'boolean');
      const others = values.filter((value) => typeof value !== 'boolean');
      if (bools.length === 2) merged.push({ kind: 'boolean' });
      else if (bools.length) merged.push({ kind: 'enum', values: bools });
      if (others.length) merged.push({ kind: 'enum', values: others.sort() });
    }
    const unique = [];
    const keys = new Set();
    for (const shape of merged) {
      const key = JSON.stringify(shape);
      if (!keys.has(key)) {
        keys.add(key);
        unique.push(shape);
      }
    }
    if (unique.length === 1) return unique[0];
    return { kind: 'union', of: unique };
  }

  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const [element] = checker.getTypeArguments(type);
    return {
      kind: 'array',
      items: element ? shapeOf(checker, element, depth, seen) : { kind: 'any' },
    };
  }

  if (type.getCallSignatures().length) return { kind: 'function' };

  if (flags & ts.TypeFlags.Object || type.isIntersection()) {
    const name = typeName(type);
    if (isOpaqueObject(type))
      return { kind: 'host_object', ...(name ? { type: name } : {}) };
    // Named object types are written once under `types` and referenced.
    if (name) {
      if (!seen.defs.has(name)) {
        seen.defs.set(name, null);
        seen.defs.set(name, objectShape(checker, type, 0, seen));
      }
      return { kind: 'ref', type: name };
    }
    if (depth >= MAX_DEPTH)
      return { kind: 'any', ts: checker.typeToString(type) };
    return objectShape(checker, type, depth, seen);
  }
  return { kind: 'any', ts: checker.typeToString(type) };
}

function objectShape(checker, type, depth, seen) {
  const index = checker.getIndexInfosOfType(type);
  const properties = checker.getPropertiesOfType(type);
  if (index.length && !properties.length) {
    return {
      kind: 'map',
      entries: shapeOf(checker, index[0].type, depth + 1, seen),
    };
  }
  return {
    kind: 'object',
    fields: fieldsOf(checker, properties, depth + 1, seen),
  };
}

function fieldsOf(checker, properties, depth, seen) {
  const fields = {};
  for (const symbol of [...properties].sort((a, b) =>
    a.getName().localeCompare(b.getName())
  )) {
    const name = symbol.getName();
    if (name.startsWith('__')) continue;
    const decl = symbol.valueDeclaration ?? symbol.declarations?.[0];
    if (!decl) continue;
    const type = checker.getTypeOfSymbolAtLocation(symbol, decl);
    fields[name] = {
      required: (symbol.getFlags() & ts.SymbolFlags.Optional) === 0,
      ...shapeOf(checker, type, depth, seen),
    };
  }
  return fields;
}

export function buildAgentOptionSchema() {
  const prog = program();
  const checker = prog.getTypeChecker();
  const options = {};
  const seen = { defs: new Map() };
  for (const root of ROOTS) {
    const declaration = declarationNamed(prog, root.type);
    const type = checker.getTypeAtLocation(declaration);
    const fields = fieldsOf(
      checker,
      checker.getPropertiesOfType(type),
      1,
      seen
    );
    for (const [name, shape] of Object.entries(fields)) {
      const symbol = checker.getPropertyOfType(type, name);
      options[`${root.prefix}.${name}`] = {
        source: relativeDeclarationFile(symbol),
        ...shape,
      };
    }
  }
  return {
    $comment:
      'Generated by scripts/axir-option-schema.mjs from the TypeScript agent option types. Do not edit; run `npm run axir:option-schema`.',
    version: 1,
    roots: Object.fromEntries(ROOTS.map((root) => [root.prefix, root.type])),
    options,
    types: Object.fromEntries(
      [...seen.defs.entries()].sort(([a], [b]) => a.localeCompare(b))
    ),
  };
}

// One line per option and per type: compact, and a TS change shows up as a
// diff on the options it touches.
function render(schema) {
  const section = (entries) =>
    entries
      .map(
        ([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`
      )
      .join(',\n');
  return `{
  "$comment": ${JSON.stringify(schema.$comment)},
  "version": ${schema.version},
  "roots": ${JSON.stringify(schema.roots)},
  "options": {
${section(Object.entries(schema.options))}
  },
  "types": {
${section(Object.entries(schema.types))}
  }
}
`;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const text = render(buildAgentOptionSchema());
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(outPath, 'utf8');
    } catch {}
    if (current !== text) {
      console.error(
        'ir/axcore/data/agent-option-schema.json is stale: run `npm run axir:option-schema` and commit the result.'
      );
      process.exit(1);
    }
    console.log('agent option schema is up to date');
  } else {
    writeFileSync(outPath, text);
    const count = Object.keys(JSON.parse(text).options).length;
    console.log(
      `wrote ${path.relative(repoRoot, outPath)} (${count} options, ${text.length} bytes)`
    );
  }
}
