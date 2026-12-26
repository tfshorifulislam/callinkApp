/**
 * Resolves the target Android AudioSession output route for a call.
 *
 * - Speaker ON -> `'speaker'`
 * - Speaker OFF -> `'bluetooth'` -> `'headset'` -> `'earpiece'`
 */
export function resolveAndroidAudioRoute(
  speakerOn: boolean,
  availableOutputs: readonly string[]
): 'speaker' | 'bluetooth' | 'headset' | 'earpiece' {
  if (speakerOn) {
    return 'speaker';
  }
  if (availableOutputs.includes('bluetooth')) {
    return 'bluetooth';
  }
  if (availableOutputs.includes('headset')) {
    return 'headset';
  }
  return 'earpiece';
}
