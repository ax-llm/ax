import { describe, expect, it, vi } from 'vitest';
import { f, fn } from '../dsp/sig.js';
import { wrapFunction } from './agentInternal/runtimeGlobals.js';
import { agent } from './index.js';

function filing(policy: 'inspect' | 'data' = 'inspect') {
  const handler = vi.fn(({ ref }: { ref: string }) => ({ saved: ref }));
  const tool = fn('file')
    .namespace('ledger')
    .description('File a report')
    .arg('total', f.number().min(0))
    .arg('ref', f.string().min(1))
    .arg('memo', f.string().optional())
    .resultPolicy(policy)
    .handler(handler)
    .build();
  return { handler, tool };
}

describe('agent tool validation before dispatch', () => {
  it.each([
    ['{total: 52,ref: 3}', 'ref: Expected string'],
    ['{total: 52,ref: {ref:"abc"}}', 'ref: Expected string'],
    ['{total: 52,ref: undefined}', 'ref: Required argument is missing'],
    ['{total: NaN,ref:"abc"}', 'total: Number must be finite'],
    ['{total: Infinity,ref:"abc"}', 'total: Number must be finite'],
    ['{total: -1,ref:"abc"}', 'total: Number is below minimum'],
    ['{total: 0,ref:""}', 'ref: String is too short'],
    ['{total: 52,ref:"abc",other:1}', 'Unexpected property: other'],
    ['52,42', 'ref: Expected string'],
    ['52,"abc","ok",4', 'Too many positional arguments'],
  ])(
    'stops invalid ledger.file(%s) in the real worker',
    async (args, message) => {
      const { tool, handler } = filing();
      const program = agent('task:string -> answer:string', {
        functions: [tool],
        functionDiscovery: false,
      });
      await expect(program.test(`await ledger.file(${args})`)).rejects.toThrow(
        message
      );
      expect(handler).not.toHaveBeenCalled();
    }
  );

  it('records the rejected data call and permits a corrected positional call', async () => {
    const { tool, handler } = filing('data');
    const trace = vi.fn();
    const call = wrapFunction(
      tool,
      undefined,
      undefined,
      undefined,
      'ledger.file',
      trace
    );
    await expect(call({ ref: 'A' })).rejects.toThrow(
      'total: Required argument is missing'
    );
    expect(handler).not.toHaveBeenCalled();
    expect(trace.mock.calls[0]?.[0]).toMatchObject({
      qualifiedName: 'ledger.file',
      error: expect.stringContaining('total: Required'),
    });
    await expect(call(0, 'A', undefined)).resolves.toEqual({ saved: 'A' });
    expect(handler).toHaveBeenCalledOnce();
  });

  it('rejects one bad batch member without dropping valid siblings', async () => {
    const { tool, handler } = filing();
    const program = agent('task:string -> answer:string', {
      functions: [tool],
      functionDiscovery: false,
    });
    const result = await program.test(`const results=await batch([
      {name:"ledger.file",args:{total:8,ref:1}},
      {name:"ledger.file",args:[8,"A"]}
    ]); console.log(JSON.stringify(results))`);
    expect(String(result)).toContain('ref: Expected string');
    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0]?.[0]).toEqual({ total: 8, ref: 'A' });
  });
});
