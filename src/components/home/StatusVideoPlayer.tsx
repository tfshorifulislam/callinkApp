import { useVideoPlayer, VideoView } from 'expo-video';
import type { StyleProp, ViewStyle } from 'react-native';

type StatusVideoPlayerProps = {
  uri: string;
  style?: StyleProp<ViewStyle>;
  loop?: boolean;
  muted?: boolean;
  nativeControls?: boolean;
};

export function StatusVideoPlayer({
  uri,
  style,
  loop = true,
  muted = false,
  nativeControls = true,
}: StatusVideoPlayerProps) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = loop;
    instance.muted = muted;
    instance.play();
  });

  return (
    <VideoView
      player={player}
      style={style}
      contentFit="contain"
      nativeControls={nativeControls}
    />
  );
}
