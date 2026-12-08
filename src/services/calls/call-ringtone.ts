import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import { Platform } from 'react-native';

const RINGTONE_SOURCE = require('@/assets/sounds/incoming-call-ringtone.wav');

let player: AudioPlayer | null = null;
let ringing = false;
let sessionId = 0;

export async function startIncomingCallRingtone(): Promise<void> {
  if (Platform.OS === 'web' || ringing) return;
  ringing = true;
  const currentSession = ++sessionId;
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    });
    if (currentSession !== sessionId) return;
    if (!player) {
      player = createAudioPlayer(RINGTONE_SOURCE);
      player.loop = true;
      player.volume = 1;
    }
    player.play();
  } catch {
    if (currentSession === sessionId) {
      ringing = false;
      try {
        await setAudioModeAsync({ shouldPlayInBackground: false });
      } catch {
        // Ignore audio mode cleanup errors
      }
    }
  }
}

export async function stopIncomingCallRingtone(): Promise<void> {
  if (!ringing) return;
  ringing = false;
  sessionId += 1;
  try {
    player?.pause();
  } catch {
    // Ignore pause errors
  }
  try {
    await setAudioModeAsync({ shouldPlayInBackground: false });
  } catch {
    // Ignore audio mode cleanup errors
  }
}
