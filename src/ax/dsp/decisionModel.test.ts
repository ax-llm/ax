import { describe, expect, it } from 'vitest';
import { axIsDecisionModelField } from './decision.js';
import { AxSignature, f } from './sig.js';
import { s } from './template.js';

describe('decision model compatibility', () => {
  it('checks all current outputs independently of evidence and input types', () => {
    const sig = s(
      'photo:image -> visible:boolean, kind:class "one, two", quality:score "Low, High", target:box(evidence)'
    );
    expect(sig.getOutputFields().map(axIsDecisionModelField)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(sig.isDecisionModelCompatible()).toBe(true);
    const mixed = sig.appendOutputField('reason', f.string());
    expect(mixed.isDecisionModelCompatible()).toBe(false);
    expect(sig.isDecisionModelCompatible()).toBe(true);
    mixed.setOutputFields(sig.getOutputFields());
    expect(mixed.isDecisionModelCompatible()).toBe(true);
    expect(AxSignature.empty().isDecisionModelCompatible()).toBe(false);
  });

  it('requires usable labels and excludes internal outputs', () => {
    for (const options of [
      [],
      ['red', 'red'],
      Array.from({ length: 256 }, (_, i) => String(i)),
    ]) {
      expect(
        axIsDecisionModelField({
          name: 'color',
          type: { name: 'class', options },
        })
      ).toBe(false);
    }
    expect(
      axIsDecisionModelField({
        name: 'flag',
        type: { name: 'boolean' },
        isInternal: true,
      })
    ).toBe(false);
  });

  it.each([
    'flag?:boolean',
    'flags:boolean[]',
    'rank:number',
    'answer:string',
    'detail:object{ flag:boolean }',
    'flags:class[] "a, b"(evidence)',
    'confidence?:score "Low, High"',
  ])(
    'rejects an incompatible output even alongside a supported one: %s',
    (field) => {
      const sig = s(`ticket:string -> urgent:boolean, ${field}`);
      expect(sig.getOutputFields().map(axIsDecisionModelField)).toEqual([
        true,
        false,
      ]);
      expect(sig.isDecisionModelCompatible()).toBe(false);
    }
  );
});
