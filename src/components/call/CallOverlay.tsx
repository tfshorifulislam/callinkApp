import { VideoView } from '@livekit/react-native';
import { SymbolView } from 'expo-symbols';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/home/AvatarBadge';
import { Brand } from '@/constants/brand';
import { useCall } from '@/providers/call-provider';

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallOverlay() {
  const {
    callState,
    callType,
    peer,
    localVideoTrack,
    remoteVideoTrack,
    isMuted,
    isVideoEnabled,
    isSpeakerOn,
    isFrontCamera,
    durationSeconds,
    endReason,
    error,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleVideo,
    switchCamera,
    toggleSpeaker,
    dismissEnded,
  } = useCall();

  if (callState === 'idle') {
    return null;
  }

  const peerName = peer?.name || peer?.username || 'Callink User';
  const showRemoteVideo = callState === 'connected' && Boolean(remoteVideoTrack);
  const showLocalPip =
    (callState === 'connected' || callState === 'connecting') &&
    isVideoEnabled &&
    Boolean(localVideoTrack);

  let statusLine = '';
  if (callState === 'calling') {
    statusLine = callType === 'video' ? 'Calling (Video)...' : 'Calling...';
  } else if (callState === 'ringing') {
    statusLine =
      callType === 'video' ? 'Incoming video call' : 'Incoming audio call';
  } else if (callState === 'connecting') {
    statusLine = 'Connecting...';
  } else if (callState === 'connected') {
    statusLine = formatDuration(durationSeconds);
  } else if (callState === 'ended') {
    statusLine = endReason || 'Call ended';
  }

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (callState === 'ringing') {
          void rejectCall();
        } else if (callState === 'ended') {
          dismissEnded();
        } else {
          void endCall();
        }
      }}>
      <View style={styles.root}>
        {showRemoteVideo && remoteVideoTrack ? (
          <VideoView
            style={StyleSheet.absoluteFill}
            videoTrack={remoteVideoTrack}
            objectFit="cover"
          />
        ) : null}

        <View
          style={[
            StyleSheet.absoluteFill,
            showRemoteVideo ? styles.scrimOverVideo : styles.scrimSolid,
          ]}
        />

        <SafeAreaView style={styles.safeArea}>
          <View style={styles.topBar}>
            <View style={styles.callBadge}>
              <Text style={styles.callBadgeText}>
                {callType === 'video' ? 'VIDEO CALL' : 'AUDIO CALL'}
              </Text>
            </View>
            {showLocalPip && localVideoTrack ? (
              <View style={styles.localPip}>
                <VideoView
                  style={styles.localPipVideo}
                  videoTrack={localVideoTrack}
                  objectFit="cover"
                  mirror={isFrontCamera}
                  zOrder={1}
                />
              </View>
            ) : null}
          </View>

          <View style={styles.centerContent}>
            {!showRemoteVideo ? (
              <AvatarBadge
                uri={peer?.avatarUrl ?? null}
                name={peerName}
                size={108}
              />
            ) : null}
            <Text style={styles.peerName} numberOfLines={1}>
              {peerName}
            </Text>
            {peer?.username ? (
              <Text style={styles.peerHandle}>@{peer.username}</Text>
            ) : null}
            <Text style={styles.statusText}>{statusLine}</Text>
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>

          <View style={styles.controlsArea}>
            {callState === 'ringing' ? (
              <View style={styles.incomingRow}>
                <View style={styles.controlItem}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Decline call"
                    onPress={() => void rejectCall()}
                    style={({ pressed }) => [
                      styles.roundButton,
                      styles.endButton,
                      pressed && styles.pressed,
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'phone.down.fill',
                        android: 'call_end',
                        web: 'call_end',
                      }}
                      size={26}
                      tintColor="#FFFFFF"
                    />
                  </Pressable>
                  <Text style={styles.controlLabel}>Decline</Text>
                </View>

                <View style={styles.controlItem}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Accept call"
                    onPress={() => void acceptCall()}
                    style={({ pressed }) => [
                      styles.roundButton,
                      styles.acceptButton,
                      pressed && styles.pressed,
                    ]}>
                    <SymbolView
                      name={
                        callType === 'video'
                          ? { ios: 'video.fill', android: 'videocam', web: 'videocam' }
                          : { ios: 'phone.fill', android: 'call', web: 'call' }
                      }
                      size={26}
                      tintColor={Brand.colors.primaryForegroundDark}
                    />
                  </Pressable>
                  <Text style={styles.controlLabel}>Accept</Text>
                </View>
              </View>
            ) : callState === 'ended' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close call screen"
                onPress={dismissEnded}
                style={({ pressed }) => [
                  styles.dismissButton,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.dismissText}>Close</Text>
              </Pressable>
            ) : (
              <View style={styles.activeControlsWrapper}>
                <View style={styles.secondaryRow}>
                  <View style={styles.controlItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                      onPress={() => void toggleMute()}
                      style={({ pressed }) => [
                        styles.controlButton,
                        isMuted && styles.controlButtonActive,
                        pressed && styles.pressed,
                      ]}>
                      <SymbolView
                        name={
                          isMuted
                            ? { ios: 'mic.slash.fill', android: 'mic_off', web: 'mic_off' }
                            : { ios: 'mic.fill', android: 'mic', web: 'mic' }
                        }
                        size={22}
                        tintColor={isMuted ? '#17232C' : '#FFFFFF'}
                      />
                    </Pressable>
                    <Text style={styles.controlLabel}>
                      {isMuted ? 'Unmute' : 'Mute'}
                    </Text>
                  </View>

                  <View style={styles.controlItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isSpeakerOn ? 'Turn speaker off' : 'Turn speaker on'}
                      onPress={() => void toggleSpeaker()}
                      style={({ pressed }) => [
                        styles.controlButton,
                        isSpeakerOn && styles.controlButtonActive,
                        pressed && styles.pressed,
                      ]}>
                      <SymbolView
                        name={
                          isSpeakerOn
                            ? { ios: 'speaker.wave.2.fill', android: 'volume_up', web: 'volume_up' }
                            : { ios: 'speaker.slash.fill', android: 'volume_off', web: 'volume_off' }
                        }
                        size={22}
                        tintColor={isSpeakerOn ? '#17232C' : '#FFFFFF'}
                      />
                    </Pressable>
                    <Text style={styles.controlLabel}>Speaker</Text>
                  </View>

                  <View style={styles.controlItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isVideoEnabled ? 'Turn camera off' : 'Turn camera on'}
                      onPress={() => void toggleVideo()}
                      disabled={callState !== 'connected'}
                      style={({ pressed }) => [
                        styles.controlButton,
                        isVideoEnabled && styles.controlButtonActive,
                        callState !== 'connected' && styles.disabledButton,
                        pressed && styles.pressed,
                      ]}>
                      <SymbolView
                        name={
                          isVideoEnabled
                            ? { ios: 'video.fill', android: 'videocam', web: 'videocam' }
                            : { ios: 'video.slash.fill', android: 'videocam_off', web: 'videocam_off' }
                        }
                        size={22}
                        tintColor={isVideoEnabled ? '#17232C' : '#FFFFFF'}
                      />
                    </Pressable>
                    <Text style={styles.controlLabel}>Camera</Text>
                  </View>

                  {isVideoEnabled ? (
                    <View style={styles.controlItem}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Switch camera"
                        onPress={() => void switchCamera()}
                        disabled={callState !== 'connected'}
                        style={({ pressed }) => [
                          styles.controlButton,
                          callState !== 'connected' && styles.disabledButton,
                          pressed && styles.pressed,
                        ]}>
                        <SymbolView
                          name={{
                            ios: 'arrow.triangle.2.circlepath.camera',
                            android: 'cameraswitch',
                            web: 'cameraswitch',
                          }}
                          size={22}
                          tintColor="#FFFFFF"
                        />
                      </Pressable>
                      <Text style={styles.controlLabel}>Flip</Text>
                    </View>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="End call"
                  onPress={() => void endCall()}
                  style={({ pressed }) => [
                    styles.roundButton,
                    styles.endButton,
                    pressed && styles.pressed,
                  ]}>
                  <SymbolView
                    name={{
                      ios: 'phone.down.fill',
                      android: 'call_end',
                      web: 'call_end',
                    }}
                    size={26}
                    tintColor="#FFFFFF"
                  />
                </Pressable>
              </View>
            )}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Brand.colors.splashBackground,
  },
  scrimSolid: {
    backgroundColor: Brand.colors.splashBackground,
  },
  scrimOverVideo: {
    backgroundColor: 'rgba(15, 24, 31, 0.38)',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    minHeight: 140,
  },
  callBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  callBadgeText: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  localPip: {
    width: 104,
    height: 146,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.35)',
    backgroundColor: '#0F172A',
  },
  localPipVideo: {
    width: '100%',
    height: '100%',
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  peerName: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '700',
    marginTop: 12,
    textAlign: 'center',
  },
  peerHandle: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '500',
  },
  statusText: {
    color: Brand.colors.primary,
    fontSize: 16,
    fontWeight: '600',
    marginTop: 4,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    maxWidth: 280,
  },
  controlsArea: {
    paddingBottom: 20,
    alignItems: 'center',
  },
  incomingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    width: '100%',
    maxWidth: 280,
  },
  activeControlsWrapper: {
    alignItems: 'center',
    gap: 24,
    width: '100%',
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    flexWrap: 'wrap',
  },
  controlItem: {
    alignItems: 'center',
    gap: 8,
  },
  controlButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  controlButtonActive: {
    backgroundColor: Brand.colors.primary,
  },
  disabledButton: {
    opacity: 0.45,
  },
  controlLabel: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  roundButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endButton: {
    backgroundColor: '#EF4444',
  },
  acceptButton: {
    backgroundColor: Brand.colors.primary,
  },
  dismissButton: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  dismissText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
  },
});
