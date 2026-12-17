export const AUDIO_WAVEFORM_BAR_COUNT = 38;
export const AUDIO_PLAYBACK_SPEEDS = [1, 1.5, 2] as const;
export type AudioPlaybackSpeed = (typeof AUDIO_PLAYBACK_SPEEDS)[number];

export const MAX_STATUS_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_STATUS_AUDIO_DURATION_SECONDS = 300;

const ALLOWED_AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'mp4',
  'aac',
  'wav',
  'ogg',
  'opus',
  'webm',
  'flac',
  '3gp',
]);

const EXTENSION_TO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  webm: 'audio/webm',
  flac: 'audio/flac',
  '3gp': 'audio/3gpp',
};

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/flac',
  'audio/x-flac',
  'audio/3gpp',
]);

export function formatAudioClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function clampAudioVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Number(Math.min(1, Math.max(0, value)).toFixed(2));
}

export function nextPlaybackSpeed(current: number): AudioPlaybackSpeed {
  const idx = AUDIO_PLAYBACK_SPEEDS.indexOf(current as AudioPlaybackSpeed);
  if (idx === -1) return 1;
  return AUDIO_PLAYBACK_SPEEDS[(idx + 1) % AUDIO_PLAYBACK_SPEEDS.length];
}

export function seekFractionToSeconds(
  fraction: number,
  durationSeconds: number
): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  const safeFraction = Number.isFinite(fraction)
    ? Math.min(1, Math.max(0, fraction))
    : 0;
  return Number((safeFraction * durationSeconds).toFixed(2));
}

/**
 * Converts a native recorder dBFS metering sample (typically -160..0 dB) into
 * a normalized waveform amplitude in [0.12..1.0].
 */
export function meteringDbToAmplitude(
  meteringDb: number | null | undefined
): number {
  if (typeof meteringDb !== 'number' || !Number.isFinite(meteringDb)) {
    return 0.14;
  }
  const minDb = -55;
  const clamped = Math.min(0, Math.max(minDb, meteringDb));
  const linear = (clamped - minDb) / Math.abs(minDb);
  const scaled = 0.12 + Math.pow(linear, 1.25) * 0.88;
  return Number(Math.min(1, Math.max(0.12, scaled)).toFixed(3));
}

export function buildFallbackAudioWaveform(
  seed: string,
  barCount = AUDIO_WAVEFORM_BAR_COUNT
): number[] {
  const safeCount = Math.max(8, Math.min(64, barCount));
  let hash = 2166136261 >>> 0;
  const input = seed || 'qmeet-audio-post';
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const out: number[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    hash ^= i + 0x9e3779b9;
    hash = Math.imul(hash, 2246822519) >>> 0;
    const pos = i / Math.max(1, safeCount - 1);
    const contour = 0.68 + 0.32 * Math.sin(pos * Math.PI);
    const amp = 0.16 + ((hash >>> 0) / 4294967296) * 0.84 * contour;
    out.push(Number(Math.min(1, Math.max(0.12, amp)).toFixed(3)));
  }
  return out;
}

export function resampleWaveform(
  samples: readonly number[],
  targetCount = AUDIO_WAVEFORM_BAR_COUNT
): number[] {
  const safeCount = Math.max(8, Math.min(64, targetCount));
  const valid = samples.filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (valid.length === 0) {
    return buildFallbackAudioWaveform('empty', safeCount);
  }
  if (valid.length === safeCount) {
    return valid.map((n) => Number(Math.min(1, Math.max(0.1, n)).toFixed(3)));
  }

  const out: number[] = [];
  if (valid.length > safeCount) {
    const bucketSize = valid.length / safeCount;
    for (let i = 0; i < safeCount; i += 1) {
      const start = Math.floor(i * bucketSize);
      const end = Math.max(start + 1, Math.floor((i + 1) * bucketSize));
      let peak = 0;
      let sum = 0;
      let count = 0;
      for (let j = start; j < end && j < valid.length; j += 1) {
        const val = Math.min(1, Math.max(0.1, valid[j]));
        if (val > peak) peak = val;
        sum += val;
        count += 1;
      }
      const avg = count > 0 ? sum / count : 0.14;
      const blended = peak * 0.65 + avg * 0.35;
      out.push(Number(Math.min(1, Math.max(0.12, blended)).toFixed(3)));
    }
    return out;
  }

  for (let i = 0; i < safeCount; i += 1) {
    const exactIdx = (i / Math.max(1, safeCount - 1)) * (valid.length - 1);
    const low = Math.floor(exactIdx);
    const high = Math.min(valid.length - 1, low + 1);
    const frac = exactIdx - low;
    const interpolated = valid[low] * (1 - frac) + valid[high] * frac;
    out.push(Number(Math.min(1, Math.max(0.12, interpolated)).toFixed(3)));
  }
  return out;
}

function normalizeToBars(rawMagnitudes: number[], targetCount: number): number[] {
  if (rawMagnitudes.length === 0) {
    return buildFallbackAudioWaveform('empty-pcm', targetCount);
  }
  const sorted = [...rawMagnitudes].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 1;
  const maxRef = Math.max(p95, 1e-6);
  const normalized = rawMagnitudes.map((val) => {
    const ratio = Math.min(1, Math.max(0, val / maxRef));
    return Number((0.12 + Math.pow(ratio, 0.85) * 0.88).toFixed(3));
  });
  return resampleWaveform(normalized, targetCount);
}

/**
 * Extracts real waveform amplitudes from audio bytes: parses 16-bit PCM `data`
 * chunks directly for WAV files, and samples frame energy across compressed
 * MP3/M4A/AAC/OGG streams while skipping initial container/ID3 headers.
 */
export function extractWaveformFromAudioBytes(
  bytes: Uint8Array,
  targetCount = AUDIO_WAVEFORM_BAR_COUNT
): number[] {
  const safeCount = Math.max(8, Math.min(64, targetCount));
  if (!bytes || bytes.length < 64) {
    return buildFallbackAudioWaveform('short-bytes', safeCount);
  }

  // RIFF / WAVE PCM extraction
  if (
    bytes.length > 44 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    let offset = 12;
    let dataStart = -1;
    let dataSize = 0;
    while (offset + 8 <= bytes.length) {
      const id0 = bytes[offset];
      const id1 = bytes[offset + 1];
      const id2 = bytes[offset + 2];
      const id3 = bytes[offset + 3];
      const chunkSize =
        bytes[offset + 4] |
        (bytes[offset + 5] << 8) |
        (bytes[offset + 6] << 16) |
        ((bytes[offset + 7] << 24) >>> 0);
      if (id0 === 0x64 && id1 === 0x61 && id2 === 0x74 && id3 === 0x61) {
        dataStart = offset + 8;
        dataSize = Math.min(bytes.length - dataStart, Math.max(0, chunkSize));
        break;
      }
      const next = offset + 8 + Math.max(0, chunkSize) + (chunkSize % 2);
      if (next <= offset) break;
      offset = next;
    }

    if (dataStart > 0 && dataSize >= safeCount * 2) {
      const sampleCount = Math.floor(dataSize / 2);
      const samplesPerBar = Math.max(1, Math.floor(sampleCount / safeCount));
      const magnitudes: number[] = [];
      for (let i = 0; i < safeCount; i += 1) {
        const startSample = i * samplesPerBar;
        const endSample = Math.min(sampleCount, startSample + samplesPerBar);
        const step = Math.max(1, Math.floor((endSample - startSample) / 64));
        let sumSq = 0;
        let n = 0;
        for (let s = startSample; s < endSample; s += step) {
          const bytePos = dataStart + s * 2;
          const lo = bytes[bytePos];
          const hi = bytes[bytePos + 1];
          let pcm = lo | (hi << 8);
          if (pcm >= 0x8000) pcm -= 0x10000;
          const norm = pcm / 32768;
          sumSq += norm * norm;
          n += 1;
        }
        magnitudes.push(n > 0 ? Math.sqrt(sumSq / n) : 0);
      }
      return normalizeToBars(magnitudes, safeCount);
    }
  }

  // Compressed streams (M4A/AAC/MP3/OGG/WEBM): skip container/ID3 metadata headers
  const skipHead = Math.min(Math.floor(bytes.length * 0.08), 4096);
  const usableLength = Math.max(safeCount, bytes.length - skipHead);
  const bucketBytes = Math.max(1, Math.floor(usableLength / safeCount));
  const rawEnergies: number[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const start = skipHead + i * bucketBytes;
    const end = Math.min(bytes.length, start + bucketBytes);
    const step = Math.max(1, Math.floor((end - start) / 128));
    let deltaSum = 0;
    let count = 0;
    let prev = bytes[start] ?? 0;
    for (let j = start + step; j < end; j += step) {
      deltaSum += Math.abs(bytes[j] - prev);
      prev = bytes[j];
      count += 1;
    }
    rawEnergies.push(count > 0 ? deltaSum / count : 0);
  }

  return normalizeToBars(rawEnergies, safeCount);
}

export function validateSelectedAudioFile(input: {
  fileName?: string | null;
  mimeType?: string | null;
  byteSize?: number | null;
}):
  | { ok: true; mimeType: string; fileName: string }
  | { ok: false; message: string } {
  const fileName = (input.fileName || '').trim() || `audio-${Date.now()}.m4a`;
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;
  const dotIdx = baseName.lastIndexOf('.');
  const ext =
    dotIdx >= 0 && dotIdx < baseName.length - 1
      ? baseName.slice(dotIdx + 1).toLowerCase()
      : '';

  const baseMime = (input.mimeType || '').split(';')[0]?.trim().toLowerCase() || '';

  if (ext && !ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      message:
        'Unsupported audio file format. Allowed: MP3, M4A, AAC, WAV, OGG, OPUS, WebM, FLAC.',
    };
  }

  let resolvedMime = baseMime;
  if (!resolvedMime || resolvedMime === 'application/octet-stream') {
    resolvedMime = ext && EXTENSION_TO_MIME[ext] ? EXTENSION_TO_MIME[ext] : '';
  }
  if (!resolvedMime || !ALLOWED_AUDIO_MIMES.has(resolvedMime)) {
    return {
      ok: false,
      message:
        'Please select a valid audio file (MP3, M4A, AAC, WAV, OGG, OPUS, WebM, or FLAC).',
    };
  }

  const bytes = typeof input.byteSize === 'number' ? input.byteSize : 0;
  if (bytes <= 0) {
    return {
      ok: false,
      message: 'Selected audio file appears empty or unreadable.',
    };
  }
  if (bytes > MAX_STATUS_AUDIO_BYTES) {
    return {
      ok: false,
      message: `Audio files must be ${Math.round(MAX_STATUS_AUDIO_BYTES / (1024 * 1024))} MB or smaller.`,
    };
  }

  return { ok: true, mimeType: resolvedMime, fileName };
}
