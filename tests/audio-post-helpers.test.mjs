import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  AUDIO_PLAYBACK_SPEEDS,
  AUDIO_WAVEFORM_BAR_COUNT,
  MAX_STATUS_AUDIO_BYTES,
  buildFallbackAudioWaveform,
  clampAudioVolume,
  extractWaveformFromAudioBytes,
  formatAudioClock,
  meteringDbToAmplitude,
  nextPlaybackSpeed,
  resampleWaveform,
  seekFractionToSeconds,
  validateSelectedAudioFile,
} from '../src/components/home/audio-post-helpers.ts';

function buildSyntheticWav(samples) {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
  return new Uint8Array(buffer);
}

describe('Audio Post Helpers', () => {
  it('formats playback clock across seconds, minutes, hours, and edge inputs', () => {
    assert.equal(formatAudioClock(0), '0:00');
    assert.equal(formatAudioClock(-10), '0:00');
    assert.equal(formatAudioClock(Number.NaN), '0:00');
    assert.equal(formatAudioClock(7.9), '0:07');
    assert.equal(formatAudioClock(65), '1:05');
    assert.equal(formatAudioClock(3661), '1:01:01');
  });

  it('cycles speeds strictly across 1x -> 1.5x -> 2x -> 1x and clamps volume & seeking', () => {
    assert.deepEqual([...AUDIO_PLAYBACK_SPEEDS], [1, 1.5, 2]);
    assert.equal(nextPlaybackSpeed(1), 1.5);
    assert.equal(nextPlaybackSpeed(1.5), 2);
    assert.equal(nextPlaybackSpeed(2), 1);
    assert.equal(nextPlaybackSpeed(99), 1);

    assert.equal(clampAudioVolume(-0.4), 0);
    assert.equal(clampAudioVolume(1.8), 1);
    assert.equal(clampAudioVolume(0.456), 0.46);
    assert.equal(clampAudioVolume(Number.NaN), 1);

    assert.equal(seekFractionToSeconds(0.5, 120), 60);
    assert.equal(seekFractionToSeconds(-1, 120), 0);
    assert.equal(seekFractionToSeconds(2, 120), 120);
    assert.equal(seekFractionToSeconds(0.4, 0), 0);
  });

  it('maps dBFS microphone metering to normalized waveform bars and resamples cleanly', () => {
    assert.equal(meteringDbToAmplitude(null), 0.14);
    assert.equal(meteringDbToAmplitude(-160), 0.12);
    assert.equal(meteringDbToAmplitude(0), 1);
    assert.ok(meteringDbToAmplitude(-20) > meteringDbToAmplitude(-45));

    const fallbackA = buildFallbackAudioWaveform('post-1');
    const fallbackB = buildFallbackAudioWaveform('post-1');
    assert.equal(fallbackA.length, AUDIO_WAVEFORM_BAR_COUNT);
    assert.deepEqual(fallbackA, fallbackB);
    assert.ok(fallbackA.every((n) => n >= 0.12 && n <= 1));

    const downsampled = resampleWaveform(
      Array.from({ length: 120 }, (_, i) => (i % 10 === 0 ? 0.9 : 0.2)),
      AUDIO_WAVEFORM_BAR_COUNT
    );
    assert.equal(downsampled.length, AUDIO_WAVEFORM_BAR_COUNT);

    const upsampled = resampleWaveform([0.2, 0.8], AUDIO_WAVEFORM_BAR_COUNT);
    assert.equal(upsampled.length, AUDIO_WAVEFORM_BAR_COUNT);
    assert.ok(upsampled[0] < upsampled[upsampled.length - 1]);
  });

  it('extracts genuine PCM amplitude dynamics from WAV audio bytes and compressed streams', () => {
    const sampleCount = AUDIO_WAVEFORM_BAR_COUNT * 80;
    const pcm = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      // Quiet first half, loud second half
      pcm[i] = i < sampleCount / 2 ? 40 : (i % 2 === 0 ? 22000 : -22000);
    }
    const wavBytes = buildSyntheticWav(pcm);
    const wavBars = extractWaveformFromAudioBytes(wavBytes, AUDIO_WAVEFORM_BAR_COUNT);

    assert.equal(wavBars.length, AUDIO_WAVEFORM_BAR_COUNT);
    const earlyAvg =
      wavBars.slice(0, 10).reduce((a, b) => a + b, 0) / 10;
    const lateAvg =
      wavBars.slice(-10).reduce((a, b) => a + b, 0) / 10;
    assert.ok(
      lateAvg > earlyAvg + 0.3,
      `Expected loud tail (${lateAvg}) to exceed quiet head (${earlyAvg})`
    );

    const compressed = new Uint8Array(8192);
    for (let i = 4096; i < compressed.length; i += 1) {
      compressed[i] = i % 2 === 0 ? 240 : 12;
    }
    const compressedBars = extractWaveformFromAudioBytes(
      compressed,
      AUDIO_WAVEFORM_BAR_COUNT
    );
    assert.equal(compressedBars.length, AUDIO_WAVEFORM_BAR_COUNT);
    assert.ok(compressedBars[compressedBars.length - 2] > compressedBars[0]);
  });

  it('validates uploaded audio formats, octet-stream fallbacks, empty files, and size limits', () => {
    const mp3 = validateSelectedAudioFile({
      fileName: 'voice-memo.mp3',
      mimeType: 'audio/mpeg',
      byteSize: 1024 * 512,
    });
    assert.equal(mp3.ok, true);
    if (mp3.ok) assert.equal(mp3.mimeType, 'audio/mpeg');

    const fallbackOctet = validateSelectedAudioFile({
      fileName: 'track.m4a',
      mimeType: 'application/octet-stream',
      byteSize: 2048,
    });
    assert.equal(fallbackOctet.ok, true);
    if (fallbackOctet.ok) assert.equal(fallbackOctet.mimeType, 'audio/mp4');

    const badExt = validateSelectedAudioFile({
      fileName: 'malware.exe',
      mimeType: 'audio/mpeg',
      byteSize: 2048,
    });
    assert.equal(badExt.ok, false);

    const emptyFile = validateSelectedAudioFile({
      fileName: 'empty.wav',
      mimeType: 'audio/wav',
      byteSize: 0,
    });
    assert.equal(emptyFile.ok, false);

    const oversized = validateSelectedAudioFile({
      fileName: 'huge.flac',
      mimeType: 'audio/flac',
      byteSize: MAX_STATUS_AUDIO_BYTES + 1,
    });
    assert.equal(oversized.ok, false);
  });
});
