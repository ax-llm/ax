import type {
  AxMCPListeningHandle,
  AxMCPRequestOptions,
  AxMCPTransport,
} from '../transport.js';
import type {
  AxMCPJSONRPCMessage,
  AxMCPJSONRPCNotification,
  AxMCPJSONRPCRequest,
  AxMCPJSONRPCResponse,
} from '../types.js';

export interface AxMCPWebSocketLike {
  readyState: number;
  /**
   * Set to `'arraybuffer'` by the transport so that binary frames arrive in a
   * form it can decode synchronously.
   */
  binaryType?: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: 'open' | 'message' | 'error' | 'close',
    listener: (event: any) => void,
    options?: { once?: boolean }
  ): void;
}

export interface AxMCPWebSocketTransportOptions {
  protocols?: string | string[];
  webSocketFactory?: (
    url: string,
    protocols?: string | string[]
  ) => AxMCPWebSocketLike;
}

export class AxMCPWebSocketTransport implements AxMCPTransport {
  readonly eraHint = 'legacy' as const;
  private socket?: AxMCPWebSocketLike;
  private connectPromise?: Promise<void>;
  private listeningDone?: Promise<void>;
  private resolveListening?: () => void;
  private rejectListening?: (error: unknown) => void;
  private closing = false;
  private protocolVersion?: string;
  private handler?: (
    message: Readonly<AxMCPJSONRPCMessage>
  ) => void | Promise<void>;
  private readonly pending = new Map<
    string | number,
    {
      resolve: (response: AxMCPJSONRPCResponse<unknown>) => void;
      reject: (error: unknown) => void;
    }
  >();

  constructor(
    private readonly url: string,
    private readonly options: Readonly<AxMCPWebSocketTransportOptions> = {}
  ) {}

  async connect(): Promise<void> {
    if (this.socket?.readyState === 1) return;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      const factory =
        this.options.webSocketFactory ??
        ((url, protocols) =>
          protocols === undefined
            ? new WebSocket(url)
            : new WebSocket(url, protocols));
      const socket = factory(this.url, this.options.protocols);
      // Servers may send JSON-RPC in binary frames. Browsers and Node's global
      // WebSocket deliver those as a Blob by default, which cannot be read
      // synchronously.
      socket.binaryType = 'arraybuffer';
      this.socket = socket;
      this.closing = false;
      this.listeningDone = new Promise<void>((resolveDone, rejectDone) => {
        this.resolveListening = resolveDone;
        this.rejectListening = rejectDone;
      });
      // Only startListening() hands this promise out. Without a listener, a
      // close would reject it unhandled, which ends a Node process.
      this.listeningDone.catch(() => {});
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', (event) => reject(event), {
        once: true,
      });
      socket.addEventListener('message', (event) => {
        let messages: AxMCPJSONRPCMessage[];
        try {
          messages = this.parsePayload(webSocketMessageText(event.data));
        } catch (error) {
          // A frame that is not MCP JSON-RPC ends the connection, as in the
          // other Ax languages, instead of throwing where nothing catches it.
          this.fail(socket, error);
          return;
        }
        void this.dispatch(messages);
      });
      socket.addEventListener('close', () => {
        // A socket replaced by a newer connection must not touch its state.
        if (this.socket !== undefined && this.socket !== socket) return;
        for (const pending of this.pending.values()) {
          pending.reject(new Error('MCP WebSocket closed'));
        }
        this.pending.clear();
        if (this.closing) this.resolveListening?.();
        else this.rejectListening?.(new Error('MCP WebSocket closed'));
        if (this.socket === socket) this.socket = undefined;
      });
    });
    try {
      await this.connectPromise;
    } finally {
      this.connectPromise = undefined;
    }
  }

  async startListening(): Promise<AxMCPListeningHandle> {
    await this.connect();
    return {
      done: this.listeningDone ?? Promise.resolve(),
      close: () => this.close(),
    };
  }

  setProtocolVersion(protocolVersion: string): void {
    this.protocolVersion = protocolVersion;
  }

  takeRequestMetadata(): Readonly<{ retryCount?: number }> {
    return { retryCount: 0 };
  }

  setMessageHandler(
    handler: (message: Readonly<AxMCPJSONRPCMessage>) => void | Promise<void>
  ): void {
    this.handler = handler;
  }

  async send(
    message: Readonly<AxMCPJSONRPCRequest<unknown>>,
    options?: Readonly<AxMCPRequestOptions>
  ): Promise<AxMCPJSONRPCResponse<unknown>> {
    if (this.socket?.readyState !== 1) await this.connect();
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.pending.delete(message.id);
        reject(options?.signal?.reason ?? new Error('MCP request aborted'));
      };
      if (options?.signal?.aborted) return abort();
      options?.signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(message.id, {
        resolve: (response) => {
          options?.signal?.removeEventListener('abort', abort);
          resolve(response);
        },
        reject: (error) => {
          options?.signal?.removeEventListener('abort', abort);
          reject(error);
        },
      });
      try {
        this.socket!.send(JSON.stringify(message));
      } catch (error) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        pending?.reject(error);
      }
    });
  }

  async sendBatch(
    messages: readonly Readonly<AxMCPJSONRPCRequest<unknown>>[],
    options?: Readonly<AxMCPRequestOptions>
  ): Promise<readonly AxMCPJSONRPCResponse<unknown>[]> {
    if (this.protocolVersion !== '2025-03-26') {
      throw new Error(
        `JSON-RPC batching is not allowed for MCP ${this.protocolVersion ?? 'before negotiation'}`
      );
    }
    if (messages.length === 0) throw new Error('MCP batch cannot be empty');
    if (
      new Set(messages.map((message) => message.id)).size !== messages.length
    ) {
      throw new Error('MCP batch request IDs must be unique');
    }
    if (this.socket?.readyState !== 1) await this.connect();
    const promises = messages.map(
      (message) =>
        new Promise<AxMCPJSONRPCResponse<unknown>>((resolve, reject) => {
          const abort = () => {
            this.pending.delete(message.id);
            reject(options?.signal?.reason ?? new Error('MCP batch aborted'));
          };
          if (options?.signal?.aborted) {
            abort();
            return;
          }
          options?.signal?.addEventListener('abort', abort, { once: true });
          this.pending.set(message.id, {
            resolve: (response) => {
              options?.signal?.removeEventListener('abort', abort);
              resolve(response);
            },
            reject: (error) => {
              options?.signal?.removeEventListener('abort', abort);
              reject(error);
            },
          });
        })
    );
    try {
      this.socket!.send(JSON.stringify(messages));
    } catch (error) {
      for (const message of messages) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        pending?.reject(error);
      }
      return Promise.all(promises);
    }
    return Promise.all(promises);
  }

  async sendNotification(
    message: Readonly<AxMCPJSONRPCNotification>
  ): Promise<void> {
    if (this.socket?.readyState !== 1) await this.connect();
    this.socket!.send(JSON.stringify(message));
  }

  async sendResponse(message: Readonly<AxMCPJSONRPCResponse>): Promise<void> {
    if (this.socket?.readyState !== 1) await this.connect();
    this.socket!.send(JSON.stringify(message));
  }

  close(): void {
    this.closing = true;
    this.socket?.close(1000, 'MCP client closed');
    if (!this.socket) this.resolveListening?.();
  }

  private parsePayload(payload: string): AxMCPJSONRPCMessage[] {
    const parsed = JSON.parse(payload) as
      | AxMCPJSONRPCMessage
      | AxMCPJSONRPCMessage[];
    if (Array.isArray(parsed) && this.protocolVersion !== '2025-03-26') {
      throw new Error(
        `JSON-RPC batching is not allowed for MCP ${this.protocolVersion ?? 'before negotiation'}`
      );
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    for (const message of messages) {
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        throw new Error('Invalid MCP WebSocket message');
      }
    }
    return messages;
  }

  // Rejects every pending request and the listening handle with `error`, then
  // closes the socket.
  private fail(socket: AxMCPWebSocketLike, error: unknown): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.rejectListening?.(error);
    // Browsers and Node's WebSocket accept only 1000 or 3000-4999 here.
    try {
      socket.close(1000, 'Invalid MCP message');
    } catch {
      // The socket is already closing.
    }
  }

  private async dispatch(messages: AxMCPJSONRPCMessage[]): Promise<void> {
    for (const message of messages) {
      if ('id' in message && !('method' in message) && message.id !== null) {
        const pending = this.pending.get(message.id);
        if (pending) {
          this.pending.delete(message.id);
          pending.resolve(message as AxMCPJSONRPCResponse<unknown>);
          continue;
        }
      }
      await this.handler?.(message);
    }
  }
}

// A binary frame carries the same UTF-8 JSON text as a text frame.
function webSocketMessageText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(data);
  }
  throw new Error(
    `Cannot read an MCP WebSocket message delivered as ${Object.prototype.toString.call(data).slice(8, -1)}; expected text or an ArrayBuffer`
  );
}
