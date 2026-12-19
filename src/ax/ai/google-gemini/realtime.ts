// cspell:words Fola webrtc
import { parseWebSocketMessage } from '../../util/websocket.js';
import { axCheckExecution } from '../executionGuard.js';
import type { AxAIServiceOptions, AxChatRequest } from '../types.js';
import { axEmitUsageEvent } from '../usage.js';

export type AxRealtimeModel = 'gemini-live-1' | 'gemini-live-duplex-1';

export type AxRealtimeSessionConfig = {
  model?: string;
  systemInstruction?: string;
  initialContext?: string;
  voice?: string;
  language?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  functions?: AxChatRequest['functions'];
};

export type AxRealtimeSessionCredentials = {
  model: AxRealtimeModel;
  interactionId: string;
  authToken: string;
};

export type AxRealtimeSessionRequest = AxRealtimeSessionConfig & {
  /** Credentials previously minted by a trusted backend for this interaction. */
  credentials?: AxRealtimeSessionCredentials;
  /** Use native media tracks in a browser. Without this, use WebSocket PCM. */
  webRTC?: {
    mediaStream: MediaStream;
    onTrack: (event: RTCTrackEvent) => void;
  };
};

export type AxRealtimeSessionEvent =
  | { type: 'audio'; data: string; sampleRate: 24000; streamId?: string }
  | {
      type: 'transcript';
      transcriptId: string;
      source: 'user' | 'model';
      phase: 'start' | 'delta' | 'stop';
      text?: string;
      interim?: boolean;
    }
  | {
      type: 'tool.call';
      call: { id: string; name: string; arguments: object };
    }
  | { type: 'status'; status: string }
  | { type: 'interrupted' }
  | { type: 'reconnect' }
  | {
      type: 'usage';
      cumulative: boolean;
      usage: Readonly<Record<string, unknown>>;
    };

export interface AxRealtimeSession {
  readonly model: AxRealtimeModel;
  readonly interactionId: string;
  readonly signal: AbortSignal;
  events(): AsyncIterable<AxRealtimeSessionEvent>;
  /** Send base64 signed little-endian 16 kHz mono PCM. */
  sendAudio(data: string): void;
  /** Send base64 JPEG, at most one frame per second. */
  sendVideo(data: string): void;
  /** Discrete text input on Gemini Live 1. */
  sendText(text: string): void;
  submitToolResult(callId: string, result: unknown, isError?: boolean): void;
  /** Complete the interaction and wait for final usage and terminal acknowledgement. */
  complete(): Promise<void>;
  /** Immediately release the transport. */
  close(): void;
}

type WireEvent = Record<string, unknown>;
type HeadersFor = (url: string) => Promise<Record<string, string>>;

const baseURL = 'https://generativelanguage.googleapis.com/v1beta';
const websocketURL =
  'wss://generativelanguage.googleapis.com/v1beta/interactions/live';

function requireModel(model: string | undefined): AxRealtimeModel {
  if (model === 'gemini-live-1' || model === 'gemini-live-duplex-1') {
    return model;
  }
  throw new Error(
    'Realtime sessions require gemini-live-1 or gemini-live-duplex-1'
  );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function post(
  url: string,
  body: object,
  headers: Record<string, string>,
  options: Readonly<AxAIServiceOptions>,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    throw new Error(
      `Gemini Live Interactions request failed: HTTP ${response.status}`
    );
  }
  const data = asRecord(await response.json());
  if (!data) throw new Error('Invalid Gemini Live Interactions response');
  return data;
}

/** Internal session provisioning. The long-lived key stays on the backend. */
export async function createGeminiRealtimeCredentials(
  request: Readonly<AxRealtimeSessionConfig>,
  headersFor: HeadersFor,
  options: Readonly<AxAIServiceOptions>
): Promise<AxRealtimeSessionCredentials> {
  const model = requireModel(request.model);
  if (model === 'gemini-live-duplex-1' && request.thinkingLevel === 'minimal') {
    throw new Error(
      'Gemini Live Duplex 1 requires low, medium, or high thinking'
    );
  }
  const signal = AbortSignal.any([
    ...(options.abortSignal ? [options.abortSignal] : []),
    AbortSignal.timeout(options.timeout ?? 30_000),
  ]);
  await axCheckExecution({
    operation: 'chat',
    provider: 'GoogleGeminiAI',
    model,
    streaming: true,
    context: options.usageContext,
    executionPath: options.executionPath,
  });
  const url = `${baseURL}/interactions`;
  const data = await post(
    url,
    {
      model,
      store: false,
      ...(request.systemInstruction
        ? { system_instruction: request.systemInstruction }
        : {}),
      ...(request.initialContext
        ? { input: request.initialContext, input_mode: 'silent' }
        : {}),
      ...(request.functions?.length
        ? {
            tools: request.functions.map(
              ({ name, description, parameters }) => ({
                type: 'function',
                name,
                description,
                ...(parameters ? { parameters } : {}),
              })
            ),
          }
        : {}),
      generation_config: {
        ...(request.thinkingLevel
          ? { thinking_level: request.thinkingLevel }
          : {}),
        ...(request.voice || request.language
          ? {
              speech_config: [
                {
                  voice: request.voice ?? 'Fola',
                  ...(request.language ? { language: request.language } : {}),
                },
              ],
            }
          : {}),
        audio_config: { input_stream: 'audio/pcm;rate=16000' },
      },
    },
    await headersFor(url),
    options,
    signal
  );
  const interactionId = asString(data.id);
  if (!interactionId) throw new Error('Gemini Live interaction ID is missing');
  const tokenURL = `${url}/${encodeURIComponent(interactionId)}/auth_tokens`;
  const token = await post(
    tokenURL,
    {},
    await headersFor(tokenURL),
    options,
    signal
  );
  const authToken = asString(token.auth_token);
  if (!authToken) throw new Error('Gemini Live interaction token is missing');
  return { model, interactionId, authToken };
}

type Transport = {
  send(data: string): void;
  close(): void;
};

type TransportCallbacks = {
  ready: () => void;
  message: (event: MessageEvent) => void;
  error: (error: Error) => void;
  close: () => void;
};

function connectWebSocket(
  credentials: AxRealtimeSessionCredentials,
  options: Readonly<AxAIServiceOptions>,
  callbacks: TransportCallbacks
): Transport {
  const Socket = options.webSocket ?? globalThis.WebSocket;
  if (!Socket) throw new Error('Gemini Live requires a WebSocket constructor');
  const socket: WebSocket = new Socket(
    `${websocketURL}?auth_token=${encodeURIComponent(credentials.authToken)}`
  );
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('open', () => {
    try {
      socket.send(
        JSON.stringify({
          event_type: 'interaction.connect',
          id: credentials.interactionId,
        })
      );
    } catch (error) {
      callbacks.error(
        error instanceof Error
          ? error
          : new Error('Gemini Live connection failed')
      );
    }
  });
  socket.addEventListener('message', callbacks.message);
  socket.addEventListener('error', () =>
    callbacks.error(new Error('Gemini Live WebSocket transport failed'))
  );
  socket.addEventListener('close', callbacks.close);
  return socket;
}

async function connectWebRTC(
  credentials: AxRealtimeSessionCredentials,
  webRTC: NonNullable<AxRealtimeSessionRequest['webRTC']>,
  options: Readonly<AxAIServiceOptions>,
  callbacks: TransportCallbacks,
  signal: AbortSignal
): Promise<Transport> {
  if (!globalThis.RTCPeerConnection) throw new Error('WebRTC is unavailable');
  const peer = new RTCPeerConnection();
  const close = () => peer.close();
  signal.addEventListener('abort', close, { once: true });
  try {
    peer.ontrack = webRTC.onTrack;
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') {
        callbacks.error(new Error('Gemini Live WebRTC connection failed'));
      }
    };
    for (const track of webRTC.mediaStream.getTracks()) {
      peer.addTrack(track, webRTC.mediaStream);
    }
    if (!webRTC.mediaStream.getAudioTracks().length) {
      peer.addTransceiver('audio', { direction: 'recvonly' });
    }
    const channels = new Set<RTCDataChannel>();
    let activeChannel: RTCDataChannel | undefined;
    const attachChannel = (channel: RTCDataChannel) => {
      if (channels.has(channel)) return;
      channels.add(channel);
      channel.binaryType = 'arraybuffer';
      const onOpen = () => {
        activeChannel = channel;
        callbacks.ready();
      };
      channel.addEventListener('open', onOpen);
      channel.addEventListener('message', callbacks.message);
      channel.addEventListener('error', () =>
        callbacks.error(new Error('Gemini Live WebRTC data channel failed'))
      );
      channel.addEventListener('close', () => {
        channels.delete(channel);
        if (activeChannel === channel) {
          activeChannel = [...channels].find(
            (candidate) => candidate.readyState === 'open'
          );
        }
        if (!activeChannel && channels.size === 0) callbacks.close();
      });
      if (channel.readyState === 'open') onOpen();
    };
    peer.addEventListener('datachannel', (event) => {
      if (event.channel.label === 'events') attachChannel(event.channel);
    });
    attachChannel(peer.createDataChannel('events'));

    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          signal.removeEventListener('abort', onAbort);
          peer.removeEventListener('icegatheringstatechange', onChange);
        };
        const onAbort = () => {
          cleanup();
          reject(signal.reason);
        };
        const onChange = () => {
          if (peer.iceGatheringState === 'complete') {
            cleanup();
            resolve();
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        peer.addEventListener('icegatheringstatechange', onChange);
        if (signal.aborted) onAbort();
        else onChange();
      });
    }
    const url = `${baseURL}/interactions/${encodeURIComponent(credentials.interactionId)}:webrtc?auth_token=${encodeURIComponent(credentials.authToken)}`;
    const offer = peer.localDescription?.sdp;
    if (!offer) throw new Error('Gemini Live WebRTC offer is missing');
    const data = await post(url, { offer_sdp: offer }, {}, options, signal);
    const sdp = asString(data.answer_sdp);
    if (!sdp) throw new Error('Gemini Live WebRTC answer is missing');
    await peer.setRemoteDescription({ type: 'answer', sdp });
    return {
      send(data) {
        if (!activeChannel || activeChannel.readyState !== 'open') {
          throw new Error('Gemini Live WebRTC data channel is not open');
        }
        activeChannel.send(data);
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  } finally {
    signal.removeEventListener('abort', close);
  }
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = (error) => rej(error);
  });
  return { promise, resolve, reject };
}

/** Internal connection owner for one continuous live interaction. */
export async function openGeminiRealtimeSession(
  credentials: AxRealtimeSessionCredentials,
  webRTC: AxRealtimeSessionRequest['webRTC'],
  options: Readonly<AxAIServiceOptions>
): Promise<AxRealtimeSession> {
  const model = requireModel(credentials.model);
  const duplex = model === 'gemini-live-duplex-1';
  const abort = new AbortController();
  const setupTimeout = AbortSignal.timeout(options.timeout ?? 30_000);
  const setupSignal = AbortSignal.any([abort.signal, setupTimeout]);
  const {
    promise: ready,
    resolve: connected,
    reject: connectionFailed,
  } = deferred();
  const { promise: finished, resolve: finish, reject: failed } = deferred();
  // A remote failure can occur before the caller invokes complete().
  void finished.catch(() => {});
  void ready.catch(() => {});

  let transport: Transport | undefined;
  let ended = false;
  let readyToSend = false;
  let completing = false;
  let reconnecting = false;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let completionTimer: ReturnType<typeof setTimeout> | undefined;
  const calls = new Map<string, string>();
  const seenCalls = new Set<string>();
  const transcripts = new Map<string, 'user' | 'model'>();
  let controller!: ReadableStreamDefaultController<AxRealtimeSessionEvent>;
  const events = new ReadableStream<AxRealtimeSessionEvent>(
    {
      start(value) {
        controller = value;
      },
    },
    { highWaterMark: 1024 }
  );

  const cleanup = (
    error?: Error,
    outcome: 'completed' | 'closed' | 'cancelled' | 'reconnect' = 'closed'
  ) => {
    if (ended) return;
    ended = true;
    clearTimeout(silenceTimer);
    clearTimeout(completionTimer);
    options.abortSignal?.removeEventListener('abort', onAbort);
    setupTimeout.removeEventListener('abort', onTimeout);
    abort.abort(error);
    try {
      transport?.close();
    } catch {}
    const incomplete =
      error ?? new Error(`Gemini Live interaction ended: ${outcome}`);
    if (!readyToSend) connectionFailed(incomplete);
    if (!error && outcome === 'completed') finish();
    else failed(incomplete);
    if (error) controller.error(error);
    else controller.close();
  };
  const close = () => cleanup();
  const onAbort = () => cleanup(new Error('Gemini Live session aborted'));
  const onTimeout = () =>
    cleanup(new Error('Gemini Live connection timed out'));
  const emit = (event: AxRealtimeSessionEvent) => {
    if (ended) return;
    if ((controller.desiredSize ?? 0) <= 0) {
      cleanup(new Error('Gemini Live event consumer is too slow'));
      return;
    }
    controller.enqueue(event);
  };
  const send = (event: WireEvent) => {
    if (ended || !readyToSend || completing || !transport) {
      throw new Error('Gemini Live session is not accepting input');
    }
    const data = JSON.stringify(event);
    try {
      transport.send(data);
    } catch (error) {
      cleanup(
        error instanceof Error ? error : new Error('Gemini Live send failed')
      );
      throw error;
    }
  };

  const reportedTokens = {
    promptTokens: 0,
    cacheReadTokens: 0,
    completionTokens: 0,
    thoughtsTokens: 0,
    totalTokens: 0,
  };
  let hasCumulativeUsage = false;
  const emitUsage = (usage: Record<string, unknown>, cumulative: boolean) => {
    emit({ type: 'usage', cumulative, usage });
    // Duplex is duration-billed. Live 1 can report either incremental updates
    // or running totals on status and terminal events.
    if (duplex || ended || (!cumulative && hasCumulativeUsage)) return;
    const input = usage.total_input_tokens;
    const output = usage.total_output_tokens;
    if (typeof input !== 'number' || typeof output !== 'number') return;
    const cached =
      typeof usage.total_cached_tokens === 'number'
        ? Math.min(input, usage.total_cached_tokens)
        : 0;
    const thoughts =
      typeof usage.total_thought_tokens === 'number'
        ? usage.total_thought_tokens
        : 0;
    const tokens = {
      promptTokens: input - cached,
      cacheReadTokens: cached,
      completionTokens: output,
      thoughtsTokens: thoughts,
      totalTokens:
        typeof usage.total_tokens === 'number'
          ? usage.total_tokens
          : input + output + thoughts,
    };
    if (cumulative) hasCumulativeUsage = true;
    for (const key of Object.keys(tokens) as (keyof typeof tokens)[]) {
      if (cumulative)
        tokens[key] = Math.max(0, tokens[key] - reportedTokens[key]);
      reportedTokens[key] += tokens[key];
    }
    if (Object.values(tokens).every((value) => value === 0)) return;
    axEmitUsageEvent(
      'chat',
      {
        results: [],
        remoteSessionId: credentials.interactionId,
        modelUsage: { ai: 'GoogleGeminiAI', model, tokens },
      },
      options.usageContext,
      true
    );
  };

  const callbacks: TransportCallbacks = {
    ready() {
      if (ended || readyToSend) return;
      readyToSend = true;
      setupTimeout.removeEventListener('abort', onTimeout);
      connected();
    },
    message(message) {
      if (ended) return;
      try {
        const event = asRecord(parseWebSocketMessage(message));
        if (!event) throw new Error('Invalid Gemini Live event');
        const eventType = event.event_type;
        if (eventType === 'interaction.connected') {
          callbacks.ready();
        } else if (
          eventType === 'output.audio.append' &&
          typeof event.data === 'string'
        ) {
          emit({
            type: 'audio',
            data: event.data,
            sampleRate: 24000,
            streamId: asString(event.stream_id),
          });
        } else if (
          eventType === 'output.transcript.start' ||
          eventType === 'output.transcript.delta' ||
          eventType === 'output.transcript.stop'
        ) {
          const id = asString(event.transcript_id);
          if (!id) return;
          const source =
            event.source === 'user' || event.source === 'model'
              ? event.source
              : transcripts.get(id);
          if (!source) return;
          const phase = eventType.slice('output.transcript.'.length) as
            | 'start'
            | 'delta'
            | 'stop';
          if (phase === 'start') transcripts.set(id, source);
          if (phase === 'stop') transcripts.delete(id);
          emit({
            type: 'transcript',
            transcriptId: id,
            source,
            phase,
            text: asString(event.text),
            interim: event.transcription_type === 'interim',
          });
        } else if (eventType === 'function_call') {
          const id = asString(event.call_id);
          const name = asString(event.name);
          if (!id || !name)
            throw new Error('Invalid Gemini Live function call');
          if (seenCalls.has(id)) return;
          seenCalls.add(id);
          calls.set(id, name);
          emit({
            type: 'tool.call',
            call: { id, name, arguments: asRecord(event.arguments) ?? {} },
          });
        } else if (eventType === 'output.interrupted') {
          emit({ type: 'interrupted' });
        } else if (eventType === 'interaction.requires_reconnection') {
          reconnecting = true;
          emit({ type: 'reconnect' });
        } else if (eventType === 'usage_update') {
          const usage = asRecord(event.usage);
          if (usage) emitUsage(usage, false);
        } else if (eventType === 'interaction.status_update') {
          const usage = asRecord(event.usage);
          if (usage) emitUsage(usage, true);
          if (typeof event.status === 'string') {
            emit({ type: 'status', status: event.status });
          }
          if (event.status === 'failed') {
            cleanup(new Error('Gemini Live interaction failed'));
          }
        } else if (
          eventType === 'interaction.completed' ||
          eventType === 'interaction.cancelled' ||
          eventType === 'interaction.canceled'
        ) {
          const usage = asRecord(event.usage);
          if (usage) emitUsage(usage, true);
          emit({
            type: 'status',
            status:
              eventType === 'interaction.completed' ? 'completed' : 'cancelled',
          });
          cleanup(
            undefined,
            eventType === 'interaction.completed' ? 'completed' : 'cancelled'
          );
        } else if (eventType === 'error') {
          // Provider error messages may contain input data; return the code.
          const code = asString(asRecord(event.error)?.code);
          cleanup(
            new Error(`Gemini Live interaction error${code ? `: ${code}` : ''}`)
          );
        }
      } catch (error) {
        cleanup(
          error instanceof Error ? error : new Error('Gemini Live event failed')
        );
      }
    },
    error: cleanup,
    close: () => {
      if (reconnecting) cleanup(undefined, 'reconnect');
      else if (!ended) {
        cleanup(new Error('Gemini Live transport closed before completion'));
      }
    },
  };

  options.abortSignal?.addEventListener('abort', onAbort, { once: true });
  setupTimeout.addEventListener('abort', onTimeout, { once: true });
  try {
    if (options.abortSignal?.aborted) onAbort();
    setupSignal.throwIfAborted();
    transport = webRTC
      ? await connectWebRTC(
          credentials,
          webRTC,
          options,
          callbacks,
          setupSignal
        )
      : connectWebSocket(credentials, options, callbacks);
    if (ended) {
      transport.close();
      setupSignal.throwIfAborted();
    }
    await ready;
  } catch (error) {
    cleanup(
      error instanceof Error
        ? error
        : new Error('Gemini Live connection failed')
    );
    throw error;
  }

  // Duplex needs continuous 16 kHz PCM including during pauses. Reset
  // the silence timer on microphone input so normal 200 ms frames do not
  // alternate with unnecessary zero-PCM frames due to timer jitter.
  const silence = duplex && !webRTC ? btoa('\0'.repeat(6400)) : undefined;
  const scheduleSilence = (delay: number) => {
    if (!silence || ended || completing) return;
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      try {
        send({ event_type: 'input.audio.append', data: silence });
        scheduleSilence(200);
      } catch (error) {
        cleanup(
          error instanceof Error
            ? error
            : new Error('Gemini Live audio send failed')
        );
      }
    }, delay);
  };
  scheduleSilence(200);

  return {
    model,
    interactionId: credentials.interactionId,
    signal: abort.signal,
    async *events() {
      const reader = events.getReader();
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) return;
          yield next.value;
        }
      } finally {
        reader.releaseLock();
        close();
      }
    },
    sendAudio(data) {
      if (webRTC) throw new Error('WebRTC audio is carried by the media track');
      send({ event_type: 'input.audio.append', data });
      scheduleSilence(300);
    },
    sendVideo(data) {
      send({ event_type: 'input.video.append', mime_type: 'image/jpeg', data });
    },
    sendText(text) {
      if (duplex) {
        throw new Error(
          'Gemini Live Duplex 1 accepts text only as initial context'
        );
      }
      send({ event_type: 'input', content: [{ type: 'text', text }] });
    },
    submitToolResult(callId, result, isError = false) {
      const name = calls.get(callId);
      if (!name) throw new Error('Unknown or completed Gemini Live tool call');
      send({
        event_type: 'function_result',
        call_id: callId,
        name,
        result: result ?? null,
        is_error: isError,
      });
      calls.delete(callId);
    },
    async complete() {
      if (!ended && !completing) {
        send({ event_type: 'interaction.complete' });
        completing = true;
        clearTimeout(silenceTimer);
        if (!ended) {
          completionTimer = setTimeout(
            () => cleanup(new Error('Gemini Live completion timed out')),
            options.timeout ?? 30_000
          );
        }
      }
      await finished;
    },
    close,
  };
}
