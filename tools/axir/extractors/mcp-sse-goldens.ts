import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AxMCPStreamableHTTPTransport } from '../../../src/ax/mcp/transports/httpStreamTransport.js';

const name = 'mcp-sse-response-framing';
const request = { jsonrpc: '2.0' as const, id: 'req-1', method: 'tools/list' };
const chunksByCase = {
  'retry fields never enter the JSON payload': [
    'retry: 1.5\nretry: 10abc\nretry: -5\nretry: 98765432101234567890\n',
    'data: {"jsonrpc":"2.0","id":"req-1","result":{"ok":true}}\n\n',
  ],
  'split CRLF inside event': [
    'event: message\r\ndata: {"jsonrpc":"2.0","id":"req-1",\r',
    '\ndata: "result":{"ok":true}}\r\n\r\n',
  ],
  'CR-terminated lines at end of stream': [
    'event: message\rdata: {"jsonrpc":"2.0","id":"req-1",\r',
    'data: "result":{"ok":true}}\r',
  ],
};

const originalFetch = globalThis.fetch;
const encoder = new TextEncoder();
const cases = [];
try {
  for (const [label, chunks] of Object.entries(chunksByCase)) {
    globalThis.fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks)
              controller.enqueue(encoder.encode(chunk));
            controller.close();
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } }
      );
    const transport = new AxMCPStreamableHTTPTransport(
      'https://mcp.example/mcp'
    );
    const expected = await transport.send(request);
    cases.push({ name: label, chunks, expected });
  }
} finally {
  globalThis.fetch = originalFetch;
}

const dir = join(
  process.env.AXIR_CONFORMANCE_OUT_ROOT ?? process.cwd(),
  'ir/conformance/axmcp'
);
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, `${name}.json`),
  `${JSON.stringify({ name, kind: 'mcp', operation: 'sse_response_framing', cases }, null, 2)}\n`
);
