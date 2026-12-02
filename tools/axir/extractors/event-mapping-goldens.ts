// Capture how TypeScript resolves event input paths that walk through lists.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { s } from '../../../src/ax/dsp/template.js';
import { mapEventInput } from '../../../src/ax/event/mapping.js';
import type {
  AxEventIngress,
  AxEventInputPlan,
} from '../../../src/ax/event/types.js';

const ingress = {
  event: {
    specversion: '1.0',
    id: 'mapping-array-1',
    source: 'test://axevent',
    type: 'event.mapping.array',
    data: {
      items: [
        { name: 'first', tags: ['a', 'b'] },
        { name: 'second', tags: ['c'] },
      ],
      matrix: [
        [1, 2],
        [3, 4],
      ],
    },
  },
  trust: 'authenticated',
} as unknown as AxEventIngress;

const plan: AxEventInputPlan = {
  // A projection that lands on a list element.
  project: { root: 'data', segments: ['items', 0] },
  fields: [
    {
      field: 'secondName',
      path: { root: 'data', segments: ['items', 1, 'name'] },
    },
    {
      field: 'firstTag',
      path: { root: 'data', segments: ['items', 0, 'tags', 1] },
    },
    { field: 'cell', path: { root: 'data', segments: ['matrix', 1, 0] } },
    // Out of range: the path resolves to nothing.
    {
      field: 'missingItem',
      path: { root: 'data', segments: ['items', 5, 'name'] },
    },
    // A named key on a list resolves to nothing.
    {
      field: 'listKey',
      path: { root: 'data', segments: ['items', 'name'] },
    },
  ],
};

const signature = s(
  'name:string, secondName:string, firstTag:string, cell:number, missingItem?:string, listKey?:string -> out:string'
);

const value = mapEventInput(plan, signature, ingress);

const dir = join(
  process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd(),
  'ir/conformance/axevent'
);
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, 'mapping-array-segments.json'),
  `${JSON.stringify(
    {
      name: 'event input paths walk through lists like TypeScript',
      kind: 'event',
      operation: 'mapping',
      ingress,
      plan,
      signature_fields: signature.getInputFields().map((field) => ({
        name: field.name,
        optional: Boolean(field.isOptional),
      })),
      expected: { ok: true, value: { ...value } },
    },
    null,
    2
  )}\n`
);
