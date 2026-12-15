import type { AxAudioFormat } from './types.js';

export const axAudioMimeType = (
  format?: AxAudioFormat,
  sampleRate?: number,
  fallback = 'audio/mpeg'
): string => {
  switch (format) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'flac':
      return 'audio/flac';
    case 'opus':
      return 'audio/opus';
    case 'aac':
      return 'audio/aac';
    case 'pcm':
    case 'pcm16':
    case 'raw':
      return sampleRate ? `audio/pcm;rate=${sampleRate}` : 'audio/pcm';
    case 'mulaw':
    case 'ulaw':
      return sampleRate ? `audio/basic;rate=${sampleRate}` : 'audio/basic';
    case 'alaw':
      return sampleRate ? `audio/alaw;rate=${sampleRate}` : 'audio/alaw';
    case 'ogg':
      return 'audio/ogg';
    default:
      return fallback;
  }
};

export const axAudioFormatFromMimeType = (
  mimeType?: string
): AxAudioFormat | undefined => {
  const mt = mimeType?.toLowerCase();
  if (!mt) return undefined;
  if (mt.includes('wav')) return 'wav';
  if (mt.includes('mpeg') || mt.includes('mp3')) return 'mp3';
  if (mt.includes('flac')) return 'flac';
  if (mt.includes('opus')) return 'opus';
  if (mt.includes('aac')) return 'aac';
  if (mt.includes('ogg')) return 'ogg';
  if (mt.includes('mulaw')) return 'mulaw';
  if (mt.includes('ulaw') || mt.includes('basic')) return 'ulaw';
  if (mt.includes('alaw')) return 'alaw';
  // `audio/L16` is raw 16-bit linear PCM with no container header.
  if (mt.includes('pcm16') || mt.includes('l16')) return 'pcm16';
  if (mt.includes('pcm')) return 'pcm';
  return undefined;
};

/**
 * Read the `rate=` and `channels=` parameters that raw-PCM mime types such as
 * `audio/l16; rate=24000; channels=1` carry, since the bytes themselves don't.
 */
export const axAudioParamsFromMimeType = (
  mimeType?: string
): { sampleRate?: number; channels?: number } => {
  const params: { sampleRate?: number; channels?: number } = {};
  for (const part of mimeType?.toLowerCase().split(';').slice(1) ?? []) {
    const [key, value] = part.split('=').map((piece) => piece.trim());
    const parsed = Number(value);
    if (!value || !Number.isFinite(parsed)) continue;
    if (key === 'rate') params.sampleRate = parsed;
    if (key === 'channels') params.channels = parsed;
  }
  return params;
};

const base64ToBytes = (value: string): Uint8Array => {
  const g = globalThis as typeof globalThis & {
    Buffer?: {
      from: (value: string, encoding: 'base64') => Uint8Array;
    };
  };

  if (g.Buffer) {
    return new Uint8Array(g.Buffer.from(value, 'base64'));
  }

  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  const g = globalThis as typeof globalThis & {
    Buffer?: {
      from: (value: Uint8Array) => { toString: (encoding: 'base64') => string };
    };
  };

  if (g.Buffer) {
    return g.Buffer.from(bytes).toString('base64');
  }

  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

export const axConcatBase64 = (chunks: readonly string[]): string => {
  if (chunks.length === 0) return '';
  if (chunks.length === 1) return chunks[0] ?? '';

  const decoded = chunks.map((chunk) => base64ToBytes(chunk));
  const totalLength = decoded.reduce((sum, bytes) => sum + bytes.length, 0);
  const merged = new Uint8Array(totalLength);
  let offset = 0;

  for (const bytes of decoded) {
    merged.set(bytes, offset);
    offset += bytes.length;
  }

  return bytesToBase64(merged);
};

/** Wrap mono 16-bit little-endian PCM in a WAV container. */
export const axPcm16ToWav = (base64: string, sampleRate: number): string => {
  const pcm = base64ToBytes(base64);
  if (pcm.length % 2 !== 0) {
    throw new Error('PCM16 audio must contain complete 16-bit samples');
  }
  const wav = new Uint8Array(44 + pcm.length);
  const view = new DataView(wav.buffer);
  const encode = new TextEncoder();
  wav.set(encode.encode('RIFF'), 0);
  view.setUint32(4, wav.length - 8, true);
  wav.set(encode.encode('WAVE'), 8);
  wav.set(encode.encode('fmt '), 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wav.set(encode.encode('data'), 36);
  view.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return bytesToBase64(wav);
};
