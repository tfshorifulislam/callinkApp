import type { VideoTrack } from 'livekit-client';
import { View, type ViewStyle } from 'react-native';

type Props = {
  videoTrack?: VideoTrack | undefined;
  style?: ViewStyle;
  objectFit?: 'cover' | 'contain' | undefined;
  mirror?: boolean;
  zOrder?: number;
};

export function VideoView({ style }: Props) {
  return <View style={style} />;
}
