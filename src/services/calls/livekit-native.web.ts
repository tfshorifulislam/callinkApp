export const AndroidAudioTypePresets = {
  communication: {},
} as const;

export const AudioSession = {
  getAudioOutputs: async (): Promise<string[]> => [],
  selectAudioOutput: async (_output: string): Promise<void> => {},
  configureAudio: async (_options: unknown): Promise<void> => {},
  startAudioSession: async (): Promise<void> => {},
  stopAudioSession: async (): Promise<void> => {},
};

export function registerGlobals(): void {}
