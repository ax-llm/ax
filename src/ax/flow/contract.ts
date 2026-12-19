import type { AxField } from '../dsp/sig.js';
import { validateValue } from '../dsp/util.js';
import {
  validateNumberConstraints,
  validateStringConstraints,
} from '../dsp/validators.js';
import type { AxFlowState } from './types.js';

/** Only declared public fields cross the boundary, including on cache hits. */
export function projectFields(
  fields: readonly AxField[],
  data: unknown,
  side: 'input' | 'output'
): AxFlowState {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Expected flow ${side} to be an object`);
  }
  const result: AxFlowState = {};
  for (const field of fields) {
    if (field.isInternal) continue;
    const value = Object.hasOwn(data, field.name)
      ? (data as AxFlowState)[field.name]
      : undefined;
    if (value === undefined && field.isOptional) continue;
    if (value == null) throw new Error(`Missing flow ${side} "${field.name}"`);
    validateValue(field, value as never);
    const type = field.type;
    const items = type?.isArray ? [...(value as unknown[])] : [value];
    for (const [index, item] of items.entries()) {
      if (type?.name === 'object' && type.fields) {
        const children: AxField[] = Object.entries(type.fields).map(
          ([name, t]) => ({
            name,
            isOptional: t.isOptional,
            type: {
              ...t,
              name: t.type,
              options: t.options ? [...t.options] : undefined,
            },
          })
        );
        items[index] = projectFields(children, item, side);
      }
      if (type?.evidence && type.name !== 'box') {
        const evidence = item as AxFlowState;
        if (
          type.evidence.onRefusal === 'return' &&
          evidence?.status === 'refused'
        )
          continue;
        const selected = evidence?.value;
        if (type.name === 'boolean') {
          const probability = evidence?.probability;
          if (
            typeof probability !== 'number' ||
            !Number.isFinite(probability) ||
            probability < 0 ||
            probability > 1 ||
            selected !== probability >= (type.evidence.threshold ?? 0.5)
          ) {
            throw new Error(`Invalid boolean evidence for ${field.name}`);
          }
        }
        if (
          type.name === 'class' &&
          !type.options?.includes(selected as string)
        )
          throw new Error(`Invalid class evidence for ${field.name}`);
      }
      if (type?.name === 'number' && !type.evidence) {
        if (!Number.isFinite(item))
          throw new Error(`Invalid number for ${field.name}`);
        validateNumberConstraints(item, field);
      }
      if (type?.name === 'string') validateStringConstraints(item, field);
      if (
        type?.name === 'class' &&
        !type.evidence &&
        !type.options?.includes(item as string)
      ) {
        throw new Error(`Invalid class for ${field.name}`);
      }
    }
    result[field.name] = type?.isArray ? items : items[0];
  }
  return result;
}
