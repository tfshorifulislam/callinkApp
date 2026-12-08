export const AndroidAudioTypePresets = {
  communication: {
    manageAudioFocus: true,
    audioMode: 'inCommunication',
    audioFocusMode: 'gain',
  },
} as const;

export const AudioSession = {
  configureAudio: async (_config: unknown): Promise<void> => {},
  startAudioSession: async (): Promise<void> => {},
  stopAudioSession: async (): Promise<void> => {},
  selectAudioOutput: async (_deviceId: string): Promise<void> => {},
};

export function registerGlobals(): void {}
