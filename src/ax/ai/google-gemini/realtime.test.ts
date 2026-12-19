// cspell:words Fola
import { describe, expect, it, vi } from 'vitest';
import { axGlobals } from '../../dsp/globals.js';
import type { AxUsageEvent } from '../types.js';
import { ai } from '../wrap.js';
import { axAIGoogleGeminiLiveAudioDefaultConfig } from './live_audio.js';
import type { AxRealtimeSessionCredentials } from './realtime.js';
import { AxAIGoogleGeminiModel } from './types.js';

class FakeSocket extends EventTarget {
  static latest: FakeSocket;
  readonly sent: Record<string, unknown>[] = [];
  binaryType = 'arraybuffer';
  closed = false;
  autoComplete = true;

  constructor(readonly url: string) {
    super();
    FakeSocket.latest = this;
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(data: string): void {
    const event = JSON.parse(data);
    this.sent.push(event);
    if (event.event_type === 'interaction.connect') {
      queueMicrotask(() =>
        this.receive({ event_type: 'interaction.connected' })
      );
    }
    if (this.autoComplete && event.event_type === 'interaction.complete') {
      queueMicrotask(() =>
        this.receive({
          event_type: 'interaction.completed',
          usage: { total_audio_seconds: 12, total_audio_video_seconds: 3 },
        })
      );
    }
  }

  receive(event: Record<string, unknown>): void {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(event) })
    );
  }

  close(): void {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}

class FakeDataChannel extends EventTarget {
  label = 'events';
  readyState = 'connecting';
  binaryType = 'arraybuffer';
  sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  receive(event: Record<string, unknown>): void {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(event) })
    );
  }
}

class FakePeerConnection extends EventTarget {
  static latest: FakePeerConnection;
  readonly channel = new FakeDataChannel();
  readonly tracks: MediaStreamTrack[] = [];
  iceGatheringState = 'complete';
  localDescription?: RTCSessionDescriptionInit;
  remoteDescription?: RTCSessionDescriptionInit;
  ontrack?: (event: RTCTrackEvent) => void;
  closed = false;

  constructor() {
    super();
    FakePeerConnection.latest = this;
  }

  addTrack(track: MediaStreamTrack): void {
    this.tracks.push(track);
  }

  createDataChannel(label: string): FakeDataChannel {
    expect(label).toBe('events');
    return this.channel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'local-sdp' };
  }

  async setLocalDescription(
    description: RTCSessionDescriptionInit
  ): Promise<void> {
    this.localDescription = description;
  }

  async setRemoteDescription(
    description: RTCSessionDescriptionInit
  ): Promise<void> {
    this.remoteDescription = description;
    queueMicrotask(() => {
      this.channel.readyState = 'open';
      this.channel.dispatchEvent(new Event('open'));
    });
  }

  close(): void {
    this.closed = true;
    this.channel.dispatchEvent(new Event('close'));
  }
}

const credentials = (
  model: AxRealtimeSessionCredentials['model']
): AxRealtimeSessionCredentials => ({
  model,
  interactionId: 'interaction-1',
  authToken: 'auth_tokens/token',
});

const provider = (model: AxRealtimeSessionCredentials['model']) =>
  ai({
    name: 'google-gemini',
    apiKey: 'test-key',
    config: {
      model:
        model === 'gemini-live-1'
          ? AxAIGoogleGeminiModel.GeminiLive1
          : AxAIGoogleGeminiModel.GeminiLiveDuplex1,
    },
    options: { webSocket: FakeSocket },
  });

describe('Gemini Live Interactions', () => {
  it('preserves the Gemini 3.8 Live default', () => {
    expect(axAIGoogleGeminiLiveAudioDefaultConfig().model).toBe(
      AxAIGoogleGeminiModel.Gemini38Live
    );
  });

  it('provisions the model and interaction-scoped credentials', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'interaction-1' }))
      .mockResolvedValueOnce(
        Response.json({ auth_token: 'auth_tokens/token' })
      );

    const result = await provider('gemini-live-1').createRealtimeSessionToken(
      {
        systemInstruction: 'Answer briefly.',
        thinkingLevel: 'minimal',
        voice: 'Fola',
      },
      { fetch }
    );
    expect(result).toEqual(credentials('gemini-live-1'));
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/interactions'
    );
    expect(request?.headers).toMatchObject({ 'x-goog-api-key': 'test-key' });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: 'gemini-live-1',
      store: false,
      system_instruction: 'Answer briefly.',
      generation_config: {
        thinking_level: 'minimal',
        speech_config: [{ voice: 'Fola' }],
      },
    });
    expect(fetch.mock.calls[1]![0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/interactions/interaction-1/auth_tokens'
    );
  });

  it('streams media and tool results on one Duplex interaction', async () => {
    const session = await provider('gemini-live-duplex-1').openRealtimeSession({
      credentials: credentials('gemini-live-duplex-1'),
    });
    const socket = FakeSocket.latest;
    const reader = session.events()[Symbol.asyncIterator]();
    expect(socket.url).toContain(
      `auth_token=${encodeURIComponent('auth_tokens/token')}`
    );
    expect(socket.sent).toEqual([
      { event_type: 'interaction.connect', id: 'interaction-1' },
    ]);
    session.sendAudio('AQI=');
    session.sendVideo('ABCD');
    expect(() => session.sendText('hello')).toThrow('initial context');
    socket.receive({
      event_type: 'output.audio.append',
      stream_id: 'audio-1',
      data: 'AQI=',
    });
    expect((await reader.next()).value).toEqual({
      type: 'audio',
      streamId: 'audio-1',
      data: 'AQI=',
      sampleRate: 24000,
    });
    socket.receive({
      event_type: 'function_call',
      call_id: 'call-1',
      name: 'lookup',
      arguments: { item: 'test' },
    });
    expect((await reader.next()).value).toEqual({
      type: 'tool.call',
      call: { id: 'call-1', name: 'lookup', arguments: { item: 'test' } },
    });
    session.submitToolResult('call-1', { available: true });
    expect(() => session.submitToolResult('call-1', {})).toThrow('completed');
    expect(socket.sent.slice(1)).toEqual([
      { event_type: 'input.audio.append', data: 'AQI=' },
      {
        event_type: 'input.video.append',
        mime_type: 'image/jpeg',
        data: 'ABCD',
      },
      {
        event_type: 'function_result',
        call_id: 'call-1',
        name: 'lookup',
        result: { available: true },
        is_error: false,
      },
    ]);
    await session.complete();
    expect((await reader.next()).value).toEqual({
      type: 'usage',
      cumulative: true,
      usage: { total_audio_seconds: 12, total_audio_video_seconds: 3 },
    });
    expect((await reader.next()).value).toEqual({
      type: 'status',
      status: 'completed',
    });
    expect((await reader.next()).done).toBe(true);
    expect(socket.closed).toBe(true);
    expect(session.signal.aborted).toBe(true);
  });

  it('allows Live 1 text and interruption while keeping the connection open', async () => {
    const session = await provider('gemini-live-1').openRealtimeSession({
      credentials: credentials('gemini-live-1'),
    });
    const socket = FakeSocket.latest;
    session.sendText('The background task is done.');
    expect(socket.sent.at(-1)).toEqual({
      event_type: 'input',
      content: [{ type: 'text', text: 'The background task is done.' }],
    });
    const reader = session.events()[Symbol.asyncIterator]();
    socket.receive({ event_type: 'output.interrupted' });
    expect((await reader.next()).value).toEqual({ type: 'interrupted' });
    socket.receive({ event_type: 'interaction.status_update', status: 'idle' });
    expect((await reader.next()).value).toEqual({
      type: 'status',
      status: 'idle',
    });
    expect(socket.closed).toBe(false);
    session.close();
    expect((await reader.next()).done).toBe(true);
    await expect(session.complete()).rejects.toThrow('closed');
  });

  it('reports cumulative Live 1 usage as observer deltas exactly once', async () => {
    const observed: Readonly<AxUsageEvent>[] = [];
    const previous = axGlobals.onUsage;
    axGlobals.onUsage = (event) => {
      observed.push(event);
    };
    const session = await provider('gemini-live-1').openRealtimeSession(
      { credentials: credentials('gemini-live-1') },
      { usageContext: { attributes: { source: 'test' } } }
    );
    try {
      const socket = FakeSocket.latest;
      const first = {
        total_input_tokens: 113,
        total_output_tokens: 10,
        total_thought_tokens: 32,
        total_tokens: 155,
      };
      const final = {
        total_input_tokens: 250,
        total_output_tokens: 52,
        total_thought_tokens: 74,
        total_tokens: 376,
      };
      socket.receive({
        event_type: 'interaction.status_update',
        status: 'in_progress',
        usage: first,
      });
      socket.receive({
        event_type: 'interaction.status_update',
        status: 'idle',
        usage: final,
      });
      socket.receive({ event_type: 'interaction.completed', usage: final });
      await session.complete();
      const events = [];
      for await (const event of session.events()) {
        if (event.type === 'usage') events.push(event);
      }
      expect(events).toEqual(
        [first, final, final].map((usage) => ({
          type: 'usage',
          cumulative: true,
          usage,
        }))
      );
      expect(observed.map((event) => event.tokens)).toEqual([
        {
          promptTokens: 113,
          cacheReadTokens: 0,
          completionTokens: 10,
          thoughtsTokens: 32,
          totalTokens: 155,
        },
        {
          promptTokens: 137,
          cacheReadTokens: 0,
          completionTokens: 42,
          thoughtsTokens: 42,
          totalTokens: 221,
        },
      ]);
      expect(observed[0]).toMatchObject({
        model: 'gemini-live-1',
        remoteSessionId: 'interaction-1',
        streaming: true,
        context: { attributes: { source: 'test' } },
      });
    } finally {
      session.close();
      axGlobals.onUsage = previous;
    }
  });

  it('retains incremental Live 1 usage without double-counting final totals', async () => {
    const observed: Readonly<AxUsageEvent>[] = [];
    const previous = axGlobals.onUsage;
    axGlobals.onUsage = (event) => {
      observed.push(event);
    };
    const session = await provider('gemini-live-1').openRealtimeSession({
      credentials: credentials('gemini-live-1'),
    });
    try {
      const socket = FakeSocket.latest;
      const first = {
        total_input_tokens: 10,
        total_cached_tokens: 2,
        total_output_tokens: 5,
      };
      socket.receive({ event_type: 'usage_update', usage: first });
      socket.receive({ event_type: 'usage_update', usage: first });
      socket.receive({
        event_type: 'interaction.completed',
        usage: {
          total_input_tokens: 20,
          total_cached_tokens: 4,
          total_output_tokens: 10,
        },
      });
      await session.complete();
      expect(observed.map((event) => event.tokens)).toEqual(
        Array.from({ length: 2 }, () => ({
          promptTokens: 8,
          cacheReadTokens: 2,
          completionTokens: 5,
          thoughtsTokens: 0,
          totalTokens: 15,
        }))
      );
    } finally {
      session.close();
      axGlobals.onUsage = previous;
    }
  });

  it.each(['cancelled', 'reconnect'] as const)(
    'rejects pending completion when the interaction ends with %s',
    async (outcome) => {
      const session = await provider('gemini-live-1').openRealtimeSession({
        credentials: credentials('gemini-live-1'),
      });
      const socket = FakeSocket.latest;
      socket.autoComplete = false;
      const completion = session.complete();
      const rejected = expect(completion).rejects.toThrow(outcome);
      if (outcome === 'cancelled') {
        socket.receive({ event_type: 'interaction.cancelled' });
      } else {
        socket.receive({ event_type: 'interaction.requires_reconnection' });
        socket.close();
      }
      await rejected;
      const events = [];
      for await (const event of session.events()) events.push(event);
      expect(events).toEqual(
        outcome === 'cancelled'
          ? [{ type: 'status', status: 'cancelled' }]
          : [{ type: 'reconnect' }]
      );
    }
  );

  it('negotiates native WebRTC using the scoped token and exchanges events', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    try {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(Response.json({ answer_sdp: 'server-sdp' }));
      const track = {} as MediaStreamTrack;
      const mediaStream = {
        getTracks: () => [track],
        getAudioTracks: () => [track],
      } as unknown as MediaStream;
      const onTrack = vi.fn();
      const session = await provider('gemini-live-1').openRealtimeSession(
        {
          credentials: credentials('gemini-live-1'),
          webRTC: { mediaStream, onTrack },
        },
        { fetch }
      );
      const peer = FakePeerConnection.latest;
      expect(peer.tracks).toEqual([track]);
      expect(peer.ontrack).toBe(onTrack);
      expect(peer.remoteDescription).toEqual({
        type: 'answer',
        sdp: 'server-sdp',
      });
      expect(fetch.mock.calls[0]![0]).toBe(
        'https://generativelanguage.googleapis.com/v1beta/interactions/interaction-1:webrtc?auth_token=auth_tokens%2Ftoken'
      );
      expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({
        offer_sdp: 'local-sdp',
      });
      expect(() => session.sendAudio('AQI=')).toThrow('media track');
      session.sendText('hello');
      expect(JSON.parse(peer.channel.sent[0]!)).toEqual({
        event_type: 'input',
        content: [{ type: 'text', text: 'hello' }],
      });
      session.close();
      expect(peer.closed).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects Duplex WebRTC without an audio track before provisioning', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    try {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const mediaStream = {
        getTracks: () => [],
        getAudioTracks: () => [],
      } as unknown as MediaStream;
      await expect(
        provider('gemini-live-duplex-1').openRealtimeSession(
          { webRTC: { mediaStream, onTrack: vi.fn() } },
          { fetch }
        )
      ).rejects.toThrow('requires a WebRTC audio track');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('inserts PCM silence for Duplex during pauses and stops on close', async () => {
    vi.useFakeTimers();
    try {
      const session = await provider(
        'gemini-live-duplex-1'
      ).openRealtimeSession({
        credentials: credentials('gemini-live-duplex-1'),
      });
      const socket = FakeSocket.latest;
      await vi.advanceTimersByTimeAsync(200);
      const silence = socket.sent.at(-1);
      expect(silence?.event_type).toBe('input.audio.append');
      expect(Buffer.from(String(silence?.data), 'base64')).toEqual(
        Buffer.alloc(6400)
      );
      // Microphone frames arrive every 200 ms, so no silence should be
      // inserted before them even when a capture callback is slightly late.
      session.sendAudio('AQI=');
      const before = socket.sent.length;
      for (let frame = 0; frame < 5; frame++) {
        await vi.advanceTimersByTimeAsync(205);
        session.sendAudio('AQI=');
      }
      expect(socket.sent.slice(before)).toEqual(
        Array.from({ length: 5 }, () => ({
          event_type: 'input.audio.append',
          data: 'AQI=',
        }))
      );
      await vi.advanceTimersByTimeAsync(300);
      expect(socket.sent.at(-1)).toEqual(silence);
      session.close();
      const count = socket.sent.length;
      await vi.advanceTimersByTimeAsync(1000);
      expect(socket.sent).toHaveLength(count);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects Duplex one-turn chat before making a network request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(
      provider('gemini-live-duplex-1').chat(
        { chatPrompt: [{ role: 'user', content: 'hello' }] },
        { fetch }
      )
    ).rejects.toThrow('openRealtimeSession');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects Duplex minimal thinking before provisioning', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(
      provider('gemini-live-duplex-1').createRealtimeSessionToken(
        { thinkingLevel: 'minimal' },
        { fetch }
      )
    ).rejects.toThrow('low, medium, or high');
    expect(fetch).not.toHaveBeenCalled();
  });
});
