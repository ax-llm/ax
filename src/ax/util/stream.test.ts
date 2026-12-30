import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { TextDecoderStreamPolyfill } from './stream.js';

async function decode(chunks: (number[] | ArrayBuffer)[]): Promise<string[]> {
  const input = new ReadableStream<Uint8Array | ArrayBuffer>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          Array.isArray(chunk) ? Uint8Array.from(chunk) : chunk
        );
      }
      controller.close();
    },
  });
  const reader = input.pipeThrough(new TextDecoderStreamPolyfill()).getReader();
  const output: string[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) return output;
    output.push(value);
  }
}

describe('TextDecoderStreamPolyfill', () => {
  it('accepts a buffer from another realm mid-codepoint', async () => {
    const middle = runInNewContext(
      'new Uint8Array([0x82]).buffer'
    ) as ArrayBuffer;
    expect(middle).not.toBeInstanceOf(ArrayBuffer);
    await expect(decode([[0xe2], middle, [0xac]])).resolves.toEqual(['€']);
  });

  it('rejects undefined instead of treating it as an empty chunk', async () => {
    // @ts-expect-error Invalid input from a JavaScript caller.
    await expect(decode([undefined])).rejects.toThrow(TypeError);
  });

  it('decodes a UTF-8 code point split across byte chunks', async () => {
    await expect(decode([[0xe2], [0x82], [0xac]])).resolves.toEqual(['€']);
  });

  it('flushes an incomplete final UTF-8 sequence as a replacement character', async () => {
    await expect(decode([[0xe2, 0x82]])).resolves.toEqual(['\uFFFD']);
  });
});
