import { afterEach, describe, expect, it, vi } from 'vitest';

import { AxMCPHTTPSSETransport } from './sseTransport.js';

function sseResponse(events: string): Response {
  return new Response(events, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

// Resolves to 'connected', the rejection message, or 'pending' after `ms`.
function settleWithin(promise: Promise<void>, ms: number): Promise<string> {
  const pending = new Promise<string>((resolve) => {
    setTimeout(() => resolve('pending'), ms);
  });
  const settled = promise.then(
    () => 'connected',
    (error: Error) => error.message
  );
  return Promise.race([settled, pending]);
}

describe('AxMCPHTTPSSETransport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('connects once the endpoint event arrives', async () => {
    const events = 'event: endpoint\ndata: /messages\n\n';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => sseResponse(events))
    );
    const transport = new AxMCPHTTPSSETransport('https://mcp.example/sse');

    const outcome = await settleWithin(transport.connect(), 200);

    expect(outcome).toBe('connected');
  });

  it('rejects connect() when the stream ends before the endpoint event', async () => {
    const events = ': keep-alive\n\n';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => sseResponse(events))
    );
    const transport = new AxMCPHTTPSSETransport('https://mcp.example/sse');

    const outcome = await settleWithin(transport.connect(), 200);

    expect(outcome).toBe('Legacy MCP SSE endpoint event was not received');
  });
});
