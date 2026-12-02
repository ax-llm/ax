/* eslint-disable @typescript-eslint/naming-convention */
import { createHash } from '../util/crypto.js';

import type {
  AxChatResponseResult,
  AxFunctionResultContent,
  AxModelInfo,
} from './types.js';

/**
 * The text Ax uses for one tool result content part: the text itself, a
 * media part's description, or a short placeholder naming the media.
 */
export const functionResultPartText = (
  part: AxFunctionResultContent[number]
): string => {
  switch (part.type) {
    case 'text':
      return part.text;
    case 'image':
      return part.altText ?? `[Tool image result: ${part.mimeType}]`;
    case 'audio':
      return (
        part.transcription ??
        `[Tool audio result: ${part.mimeType ?? 'application/octet-stream'}]`
      );
    case 'file':
      return (
        part.extractedText ??
        `[Tool file result: ${part.filename ?? 'file'} (${part.mimeType})]`
      );
    case 'url':
      return (
        part.cachedContent ??
        [part.title, part.description, part.url].filter(Boolean).join('\n')
      );
  }
};

export const findItemByNameOrAlias = (
  list: readonly AxModelInfo[],
  name: string
): AxModelInfo | undefined => {
  for (const item of list) {
    if (item.name === name || item.aliases?.includes(name)) {
      return item;
    }
  }
  return undefined;
};

export const uniqBy = <T>(
  array: readonly T[],
  uniqueField: (value: T) => unknown
): T[] => {
  const uniqueValues = new Map();

  array.forEach((value: T) => {
    const field = uniqueField(value);

    if (!uniqueValues.has(field)) {
      uniqueValues.set(field, value);
    }
  });

  return Array.from(uniqueValues.values());
};

const functionCallRe = /(\w+)\((.*)\)/s;

export const parseFunction = (
  value: string
): { name: string; args?: string } | undefined => {
  let v: string[] | null;

  // extract function calls
  v = functionCallRe.exec(value);
  if (v !== null) {
    const name = v.at(1)?.trim();
    const args = v.at(2)?.trim();
    if (!name || name.length === 0) {
      throw new Error(`Invalid function format: ${value}`);
    }
    return { name, args };
  }
  return;
};

export interface mergeFunctionsState {
  lastId?: string;
}

export function mergeFunctionCalls(
  functionCalls: NonNullable<AxChatResponseResult['functionCalls']>,
  functionCallDeltas: Readonly<
    NonNullable<AxChatResponseResult['functionCalls']>
  >
) {
  for (const Fc of functionCallDeltas) {
    const fc = functionCalls.find((fc) => fc.id === Fc.id);

    if (fc) {
      if (typeof Fc.function.name === 'string' && Fc.function.name.length > 0) {
        fc.function.name = (fc.function.name ?? '') + Fc.function.name;
      }

      if (
        typeof Fc.function.params === 'string' &&
        Fc.function.params.length > 0
      ) {
        // The first delta of a streamed call may carry no argument text at all
        // (OpenAI-compatible servers may omit `arguments` there), so treat a
        // missing value as empty instead of concatenating onto `undefined`.
        fc.function.params =
          (typeof fc.function.params === 'string' ? fc.function.params : '') +
          Fc.function.params;
      }

      if (
        Fc.function.params !== null &&
        typeof Fc.function.params === 'object'
      ) {
        fc.function.params = Fc.function.params;
      }
    } else {
      functionCalls.push(Fc);
    }
  }
}

export const hashObject = (obj: object) => {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(obj));
  return hash.digest('hex');
};
