import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { buildWaveformBars } from './attachment-helpers';

type AudioWaveformBarProps = {
  seedId: string;
  progress: number;
  activeColor: string;
  inactiveColor: string;
  barCount?: number;
  maxHeight?: number;
};

/**
 * Compact multi-bar waveform indicator used for both voice notes and audio
 * file attachments, highlighting elapsed playback without per-frame layout work.
 */
export function AudioWaveformBar({
  seedId,
  progress,
  activeColor,
  inactiveColor,
  barCount = 24,
  maxHeight = 20,
}: AudioWaveformBarProps) {
  const bars = useMemo(
    () => buildWaveformBars(seedId, barCount),
    [seedId, barCount]
  );
  const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const activeBars = clamped > 0 ? Math.max(1, Math.round(clamped * bars.length)) : 0;

  return (
    <View style={[styles.row, { height: maxHeight }]} pointerEvents="none">
      {bars.map((amp, idx) => (
        <View
          key={idx}
          style={[
            styles.bar,
            {
              height: Math.max(4, Math.round(amp * maxHeight)),
              backgroundColor: idx < activeBars ? activeColor : inactiveColor,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    justifyContent: 'space-between',
    width: '100%',
  },
  bar: {
    borderRadius: 2,
    flex: 1,
    minWidth: 2,
    maxWidth: 4,
  },
});
