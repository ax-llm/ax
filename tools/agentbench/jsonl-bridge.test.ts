import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeEnvironment, JsonlBridge } from './jsonl-bridge.js';

afterEach(() => vi.unstubAllEnvs());
describe('private benchmark bridge', () => {
  it('does not pass provider credentials to subprocesses', async () => {
    vi.stubEnv('OPENAI_APIKEY', 'offline-secret-sentinel');
    expect(bridgeEnvironment().OPENAI_APIKEY).toBeUndefined();
    expect(() => bridgeEnvironment({ GOOGLE_API_KEY: 'forbidden' })).toThrow(
      'forbidden'
    );
    const bridge = new JsonlBridge({
      command: process.execPath,
      args: [
        '-e',
        `require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);console.log(JSON.stringify({id:q.id,result:{method:q.method,params:q.params,hasKey:Boolean(process.env.OPENAI_APIKEY)}}));});`,
      ],
    });
    try {
      const values = await Promise.all([
        bridge.request('read', { number: 1 }),
        bridge.request('read', { number: 2 }),
      ]);
      expect(values).toEqual([
        { method: 'read', params: { number: 1 }, hasKey: false },
        { method: 'read', params: { number: 2 }, hasKey: false },
      ]);
    } finally {
      await bridge.close();
    }
  });

  it('rejects pending calls on bounded close', async () => {
    const bridge = new JsonlBridge({
      command: process.execPath,
      args: ['-e', 'process.stdin.resume();'],
    });
    const pending = bridge.request('never').catch((error: unknown) => error);
    await bridge.close(20);
    expect(await pending).toBeInstanceOf(Error);
  });
});
