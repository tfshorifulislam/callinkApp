import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import { Platform, Vibration } from 'react-native';

import { getStoredValue, setStoredValue } from '@/services/auth/session-storage';

const INCOMING_SOURCE = require('@/assets/sounds/incoming_call_tone.mp3');
const OUTGOING_SOURCE = require('@/assets/sounds/outgoing_call_tone.wav');

type ToneKind = 'incoming' | 'outgoing';

const SOURCES: Record<ToneKind, number> = {
  incoming: INCOMING_SOURCE,
  outgoing: OUTGOING_SOURCE,
};

/**
 * Incoming-call ringtone loudness, chosen in Settings and persisted
 * locally. Normal plays at standard volume and respects the silent
 * switch/DND (playsInSilentMode: false); Loud plays at full volume,
 * bypasses the silent switch and vibrates while ringing. System
 * stream volume still applies in both modes (platform audio focus
 * rules are respected — no stream hijacking beyond play volume).
 * The mode only affects the incoming tone; outgoing ringback keeps
 * its existing behaviour.
 */
export type RingtoneMode = 'normal' | 'loud';

const RINGTONE_MODE_KEY = 'callink.ringtone.mode.v1';
const NORMAL_VOLUME = 0.8;

let cachedRingtoneMode: RingtoneMode | null = null;
let ringtoneModeLoad: Promise<RingtoneMode> | null = null;

export function getRingtoneMode(): Promise<RingtoneMode> {
  if (cachedRingtoneMode) return Promise.resolve(cachedRingtoneMode);
  if (!ringtoneModeLoad) {
    ringtoneModeLoad = (async () => {
      try {
        const stored = await getStoredValue(RINGTONE_MODE_KEY);
        cachedRingtoneMode = stored === 'loud' ? 'loud' : 'normal';
      } catch {
        cachedRingtoneMode = 'normal';
      }
      return cachedRingtoneMode;
    })();
  }
  return ringtoneModeLoad;
}

export function setRingtoneMode(mode: RingtoneMode): void {
  cachedRingtoneMode = mode;
  void setStoredValue(RINGTONE_MODE_KEY, mode).catch(() => {});
  // Apply live if an incoming tone is currently ringing.
  if (activeKind === 'incoming' && player) {
    player.volume = mode === 'loud' ? 1 : NORMAL_VOLUME;
    void setAudioModeAsync({
      playsInSilentMode: mode === 'loud',
      shouldPlayInBackground: true,
    }).catch(() => {});
    if (mode === 'loud') {
      startLoudVibration();
    } else {
      stopLoudVibration();
    }
  }
}

let vibrationActive = false;

function startLoudVibration(): void {
  if (Platform.OS !== 'android' || vibrationActive) return;
  vibrationActive = true;
  try {
    Vibration.vibrate([0, 500, 250, 500], true);
  } catch {
    vibrationActive = false;
  }
}

function stopLoudVibration(): void {
  if (!vibrationActive) return;
  vibrationActive = false;
  try {
    Vibration.cancel();
  } catch {
    // Ignore
  }
}

// At most one tone player exists at a time: starting a tone releases any
// previous player, repeat starts for the active tone are no-ops, and the
// slot is claimed synchronously before any await — so duplicate
// ringtones can never stack up, including across rapid state flips.
let activeKind: ToneKind | null = null;
let player: AudioPlayer | null = null;
let sessionId = 0;

function releasePlayer(): void {
  stopLoudVibration();
  if (!player) return;
  try {
    player.pause();
  } catch {
    // Ignore pause errors
  }
  try {
    player.remove();
  } catch {
    // Ignore release errors
  }
  player = null;
}

async function startTone(kind: ToneKind): Promise<void> {
  if (Platform.OS === 'web' || activeKind === kind) return;
  activeKind = kind;
  const currentSession = ++sessionId;
  try {
    const mode: RingtoneMode =
      kind === 'incoming' ? await getRingtoneMode() : 'loud';
    if (currentSession !== sessionId) return;
    await setAudioModeAsync({
      // Incoming Normal respects the silent switch; Loud (and the
      // outgoing ringback, preserving previous behaviour) plays
      // through it.
      playsInSilentMode: kind === 'outgoing' || mode === 'loud',
      shouldPlayInBackground: true,
    });
    if (currentSession !== sessionId) {
      // Superseded by a stop or the other tone while awaiting: never
      // start playback. Only restore the audio mode if no newer tone
      // has claimed the slot in the meantime.
      if (activeKind === null) {
        try {
          await setAudioModeAsync({ shouldPlayInBackground: false });
        } catch {
          // Ignore audio mode cleanup errors
        }
      }
      return;
    }
    releasePlayer();
    player = createAudioPlayer(SOURCES[kind]);
    player.loop = true;
    player.volume =
      kind === 'incoming' && mode === 'normal' ? NORMAL_VOLUME : 1;
    player.play();
    if (kind === 'incoming' && mode === 'loud') {
      startLoudVibration();
    }
  } catch {
    if (currentSession === sessionId) {
      activeKind = null;
      releasePlayer();
      try {
        await setAudioModeAsync({ shouldPlayInBackground: false });
      } catch {
        // Ignore audio mode cleanup errors
      }
    }
  }
}

async function stopTone(kind: ToneKind): Promise<void> {
  if (activeKind !== kind) return;
  activeKind = null;
  sessionId += 1;
  releasePlayer();
  try {
    await setAudioModeAsync({ shouldPlayInBackground: false });
  } catch {
    // Ignore audio mode cleanup errors
  }
}

export function startIncomingCallRingtone(): Promise<void> {
  return startTone('incoming');
}

export function stopIncomingCallRingtone(): Promise<void> {
  return stopTone('incoming');
}

export function startOutgoingCallTone(): Promise<void> {
  return startTone('outgoing');
}

export function stopOutgoingCallTone(): Promise<void> {
  return stopTone('outgoing');
}

/** Stop whichever tone (if any) is currently playing. Used on logout. */
export async function stopAllCallTones(): Promise<void> {
  const kind = activeKind;
  stopLoudVibration();
  if (kind) {
    await stopTone(kind);
  }
}
