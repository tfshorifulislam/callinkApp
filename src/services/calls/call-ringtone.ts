import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import { Platform } from 'react-native';

const INCOMING_SOURCE = require('@/assets/sounds/incoming-call-tone.mp3');
const OUTGOING_SOURCE = require('@/assets/sounds/outgoing-call-tone.wav');

type ToneKind = 'incoming' | 'outgoing';

const SOURCES: Record<ToneKind, number> = {
  incoming: INCOMING_SOURCE,
  outgoing: OUTGOING_SOURCE,
};

// At most one tone player exists at a time: starting a tone releases any
// previous player, repeat starts for the active tone are no-ops, and the
// slot is claimed synchronously before any await — so duplicate
// ringtones can never stack up, including across rapid state flips.
let activeKind: ToneKind | null = null;
let player: AudioPlayer | null = null;
let sessionId = 0;

function releasePlayer(): void {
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
    await setAudioModeAsync({
      playsInSilentMode: true,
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
    player.volume = 1;
    player.play();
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
