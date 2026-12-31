import { View, type StyleProp, type ViewStyle } from 'react-native';

export type VideoViewProps = {
  style?: StyleProp<ViewStyle>;
  videoTrack?: unknown;
  objectFit?: 'contain' | 'cover';
  mirror?: boolean;
  zOrder?: number;
};

export function VideoView({ style }: VideoViewProps) {
  return <View style={style} />;
}
