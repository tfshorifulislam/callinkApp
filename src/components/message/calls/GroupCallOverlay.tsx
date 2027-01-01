import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { Colors, withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useCall } from '@/providers/call-provider';
import { buildGroupCallJoinPayload } from '@/services/calls/group-call-state';
import { VideoView } from './LiveKitVideoView';

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function GroupCallOverlay() {
  const theme = useTheme();
  const { session } = useAuth();
  const currentUserId = session?.user?.id ?? '';
  const {
    groupCallUiState,
    groupCallSummary,
    groupIncomingCaller,
    groupRemoteVideoTracks,
    localVideoTrack,
    isMuted,
    isVideoEnabled,
    isSpeakerOn,
    isFrontCamera,
    durationSeconds,
    error,
    joinGroupCall,
    declineIncomingGroupCall,
    leaveGroupCall,
    endGroupCall,
    toggleMute,
    toggleVideo,
    switchCamera,
    toggleSpeaker,
  } = useCall();

  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isLandscape = windowWidth > windowHeight;

  if (groupCallUiState === 'idle' || !groupCallSummary) {
    return null;
  }

  const participants = groupCallSummary.participants ?? [];
  const remoteParticipants = participants.filter(
    (p) => p.userId !== currentUserId
  );
  const isHost = groupCallSummary.callerId === currentUserId;
  const stageWidth =
    stageSize.width > 0 ? stageSize.width : Math.max(windowWidth - 32, 240);
  const stageHeight =
    stageSize.height > 0 ? stageSize.height : Math.max(windowHeight * 0.56, 220);
  const gridGap = 10;
  const remoteCount = remoteParticipants.length;

  let tileWidth: number = stageWidth;
  let tileHeight: number = stageHeight;
  if (remoteCount === 1) {
    tileWidth = stageWidth;
    tileHeight = stageHeight;
  } else if (remoteCount === 2) {
    if (isLandscape) {
      tileWidth = Math.floor((stageWidth - gridGap) / 2);
      tileHeight = stageHeight;
    } else {
      tileWidth = stageWidth;
      tileHeight = Math.max(150, Math.floor((stageHeight - gridGap) / 2));
    }
  } else if (remoteCount >= 3) {
    const columns = isLandscape ? 3 : 2;
    const rows = Math.min(isLandscape ? 2 : 3, Math.ceil(remoteCount / columns));
    tileWidth = Math.floor((stageWidth - gridGap * (columns - 1)) / columns);
    tileHeight = Math.max(
      isLandscape ? 120 : 140,
      Math.floor((stageHeight - gridGap * (rows - 1)) / rows),
    );
  }
  const compactMode = isLandscape || remoteCount > 0;

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (groupCallUiState === 'ringing') {
          declineIncomingGroupCall();
        } else {
          void leaveGroupCall();
        }
      }}>
      <View style={styles.root}>
        <SafeAreaView
          style={[styles.safeArea, compactMode && styles.safeAreaCompact]}>
          <View style={styles.topBar}>
            <View style={[styles.topLeft, isLandscape && styles.topLeftRow]}>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  {groupCallSummary.callType === 'video'
                    ? 'GROUP VIDEO'
                    : 'GROUP AUDIO'}
                </Text>
              </View>
              <Text numberOfLines={1} style={styles.timerText}>
                {groupCallUiState === 'ringing'
                  ? `Incoming from ${groupIncomingCaller?.name || 'Group'}`
                  : groupCallUiState === 'connecting'
                    ? 'Connecting...'
                    : formatDuration(durationSeconds)}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle participants list"
              onPress={() => setParticipantsOpen((prev) => !prev)}
              style={styles.participantsPill}>
              <SymbolView
                name={{ ios: 'person.2.fill', android: 'group', web: 'group' }}
                size={16}
                tintColor={Colors.light.onMedia}
              />
              <Text style={styles.participantsPillText}>
                {participants.length}
              </Text>
            </Pressable>
          </View>

          {groupCallUiState === 'ringing' ? (
            <View style={styles.ringCenter}>
              <AvatarBadge
                uri={groupIncomingCaller?.avatarUrl ?? null}
                name={groupIncomingCaller?.name || 'Group Call'}
                size={104}
              />
              <Text style={styles.ringTitle}>
                {groupIncomingCaller?.name || 'Group Member'} started a{' '}
                {groupCallSummary.callType} call
              </Text>
              <Text style={styles.ringSub}>
                {participants.length} participant
                {participants.length === 1 ? '' : 's'} active
              </Text>
            </View>
          ) : (
            <View
              style={styles.stageArea}
              onLayout={(event) => {
                const { width: w, height: h } = event.nativeEvent.layout;
                if (w > 0 && h > 0) {
                  setStageSize((prev) =>
                    prev.width === w && prev.height === h
                      ? prev
                      : { width: w, height: h },
                  );
                }
              }}>
              <ScrollView
                contentContainerStyle={[
                  styles.grid,
                  remoteCount === 0 && styles.gridCentered,
                ]}
                showsVerticalScrollIndicator={false}>
                {remoteParticipants.length === 0 ? (
                  <View
                    style={[
                      styles.waitingTile,
                      { minHeight: Math.min(stageHeight, 240) },
                    ]}>
                    <Text style={styles.waitingText}>
                      Waiting for other members to join...
                    </Text>
                  </View>
                ) : (
                  remoteParticipants.map((p) => {
                    const track = groupRemoteVideoTracks[p.userId];
                    return (
                      <View
                        key={p.userId}
                        style={[
                          styles.tile,
                          { width: tileWidth, height: tileHeight },
                        ]}>
                        {track && !p.isCameraOff ? (
                          <VideoView
                            style={styles.tileVideo}
                            videoTrack={track}
                            objectFit="cover"
                          />
                        ) : (
                          <View style={styles.tileAvatarWrap}>
                            <AvatarBadge
                              uri={p.avatarUrl}
                              name={p.name}
                              size={remoteCount === 1 ? 84 : 64}
                            />
                          </View>
                        )}
                        <View style={styles.tileFooter}>
                          <Text numberOfLines={1} style={styles.tileName}>
                            {p.name}
                          </Text>
                          {p.isMuted ? (
                            <SymbolView
                              name={{
                                ios: 'mic.slash.fill',
                                android: 'mic_off',
                                web: 'mic_off',
                              }}
                              size={14}
                              tintColor={Colors.light.callDangerText}
                            />
                          ) : null}
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>

              {isVideoEnabled && localVideoTrack ? (
                <View
                  style={[
                    styles.localPip,
                    isLandscape ? styles.localPipLandscape : undefined,
                  ]}>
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
          )}

          {participantsOpen ? (
            <View style={styles.participantsDrawer}>
              <Text style={styles.drawerTitle}>
                Participants ({participants.length})
              </Text>
              <ScrollView style={{ maxHeight: 160 }}>
                {participants.map((p) => (
                  <View key={p.userId} style={styles.drawerRow}>
                    <AvatarBadge
                      uri={p.avatarUrl}
                      name={p.name}
                      size={30}
                    />
                    <Text numberOfLines={1} style={styles.drawerName}>
                      {p.name}
                      {p.userId === currentUserId ? ' (You)' : ''}
                    </Text>
                    <Text style={styles.drawerMeta}>
                      {p.isMuted ? 'Muted' : 'Mic on'}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View
            style={[
              styles.controlsArea,
              compactMode && styles.controlsAreaCompact,
            ]}>
            {groupCallUiState === 'ringing' ? (
              <View style={styles.ringActions}>
                <View style={styles.controlItem}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Decline group call"
                    onPress={declineIncomingGroupCall}
                    style={[styles.roundBtn, styles.endBtn]}>
                    <SymbolView
                      name={{
                        ios: 'phone.down.fill',
                        android: 'call_end',
                        web: 'call_end',
                      }}
                      size={26}
                      tintColor={Colors.light.onMedia}
                    />
                  </Pressable>
                  <Text style={styles.controlLabel}>Decline</Text>
                </View>

                <View style={styles.controlItem}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Join group call"
                    onPress={() =>
                      void joinGroupCall(buildGroupCallJoinPayload(groupCallSummary))
                    }
                    style={[styles.roundBtn, styles.acceptBtn]}>
                    <SymbolView
                      name={
                        groupCallSummary.callType === 'video'
                          ? { ios: 'video.fill', android: 'videocam', web: 'videocam' }
                          : { ios: 'phone.fill', android: 'call', web: 'call' }
                      }
                      size={26}
                      tintColor={theme.primaryForeground}
                    />
                  </Pressable>
                  <Text style={styles.controlLabel}>Join</Text>
                </View>
              </View>
            ) : (
              <View style={styles.activeControls}>
                <View style={styles.secondaryRow}>
                  <View style={styles.controlItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                      accessibilityState={{ selected: isMuted }}
                      onPress={() => void toggleMute()}
                      style={[
                        styles.controlBtn,
                        isMuted && styles.controlBtnActive,
                      ]}>
                      <SymbolView
                        name={
                          isMuted
                            ? { ios: 'mic.slash.fill', android: 'mic_off', web: 'mic_off' }
                            : { ios: 'mic.fill', android: 'mic', web: 'mic' }
                        }
                        size={22}
                        tintColor={isMuted ? theme.primaryForeground : theme.onMedia}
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
                      accessibilityState={{ selected: isSpeakerOn }}
                      onPress={() => void toggleSpeaker()}
                      style={[
                        styles.controlBtn,
                        isSpeakerOn && styles.controlBtnActive,
                      ]}>
                      <SymbolView
                        name={
                          isSpeakerOn
                            ? { ios: 'speaker.wave.2.fill', android: 'volume_up', web: 'volume_up' }
                            : { ios: 'speaker.slash.fill', android: 'volume_off', web: 'volume_off' }
                        }
                        size={22}
                        tintColor={isSpeakerOn ? theme.primaryForeground : theme.onMedia}
                      />
                    </Pressable>
                    <Text style={styles.controlLabel}>Speaker</Text>
                  </View>

                  <View style={styles.controlItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        isVideoEnabled ? 'Turn camera off' : 'Turn camera on'
                      }
                      accessibilityState={{
                        selected: isVideoEnabled,
                        disabled: groupCallUiState !== 'connected',
                      }}
                      disabled={groupCallUiState !== 'connected'}
                      onPress={() => void toggleVideo()}
                      style={[
                        styles.controlBtn,
                        isVideoEnabled && styles.controlBtnActive,
                      ]}>
                      <SymbolView
                        name={
                          isVideoEnabled
                            ? { ios: 'video.fill', android: 'videocam', web: 'videocam' }
                            : { ios: 'video.slash.fill', android: 'videocam_off', web: 'videocam_off' }
                        }
                        size={22}
                        tintColor={isVideoEnabled ? theme.primaryForeground : theme.onMedia}
                      />
                    </Pressable>
                    <Text style={styles.controlLabel}>Camera</Text>
                  </View>

                  {isVideoEnabled ? (
                    <View style={styles.controlItem}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Flip camera"
                        accessibilityState={{
                          disabled: groupCallUiState !== 'connected',
                        }}
                        disabled={groupCallUiState !== 'connected'}
                        onPress={() => void switchCamera()}
                        style={styles.controlBtn}>
                        <SymbolView
                          name={{
                            ios: 'arrow.triangle.2.circlepath.camera',
                            android: 'cameraswitch',
                            web: 'cameraswitch',
                          }}
                          size={22}
                          tintColor={Colors.light.onMedia}
                        />
                      </Pressable>
                      <Text style={styles.controlLabel}>Flip</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.exitRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Leave call"
                    onPress={() => void leaveGroupCall()}
                    style={styles.leavePill}>
                    <Text style={styles.exitText}>Leave Call</Text>
                  </Pressable>
                  {isHost ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="End call for everyone"
                      onPress={() => void endGroupCall()}
                      style={styles.endAllPill}>
                      <Text style={styles.exitText}>End for All</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            )}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.dark.splashBackground },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  safeAreaCompact: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topLeft: { flex: 1, gap: 4, marginRight: 12, minWidth: 0 },
  topLeftRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: Colors.light.callControlBg,
  },
  badgeText: {
    color: Colors.light.onMediaMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  timerText: {
    color: Colors.dark.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  participantsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: Colors.light.callControlBg,
  },
  participantsPillText: { color: Colors.light.onMedia, fontSize: 13, fontWeight: '700' },
  ringCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  ringTitle: {
    color: Colors.light.onMedia,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 8,
  },
  ringSub: { color: Colors.light.callSubtext, fontSize: 14 },
  stageArea: { flex: 1, marginVertical: 8, position: 'relative' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
  },
  gridCentered: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  waitingTile: {
    width: '100%',
    minHeight: 220,
    borderRadius: 16,
    backgroundColor: withAlpha(Colors.light.onMedia, 0.06),
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  waitingText: { color: Colors.light.onMediaMuted, fontSize: 14, fontWeight: '600' },
  tile: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.light.callBg,
    borderWidth: 1,
    borderColor: Colors.light.callBorder,
    position: 'relative',
  },
  tileVideo: { width: '100%', height: '100%' },
  tileAvatarWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tileFooter: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    maxWidth: '82%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: Colors.light.mediaControlBg,
  },
  tileName: { color: Colors.light.onMedia, fontSize: 12, fontWeight: '600', flexShrink: 1 },
  localPip: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 84,
    height: 118,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: withAlpha(Colors.light.onMedia, 0.4),
    backgroundColor: Colors.light.callBg,
  },
  localPipLandscape: {
    width: 118,
    height: 82,
  },
  localPipVideo: { width: '100%', height: '100%' },
  participantsDrawer: {
    borderRadius: 14,
    backgroundColor: withAlpha(Colors.light.onMedia, 0.1),
    padding: 12,
    gap: 8,
    marginBottom: 8,
  },
  drawerTitle: { color: Colors.light.onMedia, fontSize: 13, fontWeight: '700' },
  drawerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 5,
  },
  drawerName: { color: Colors.light.onMedia, fontSize: 13, fontWeight: '600', flex: 1 },
  drawerMeta: { color: Colors.light.callSubtext, fontSize: 11 },
  errorText: {
    color: Colors.light.callDangerText,
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 6,
  },
  controlsArea: { alignItems: 'center', paddingBottom: 12 },
  controlsAreaCompact: { paddingBottom: 2 },
  ringActions: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    width: '100%',
    maxWidth: 280,
  },
  activeControls: { alignItems: 'center', gap: 12, width: '100%' },
  secondaryRow: {
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  controlItem: { alignItems: 'center', gap: 4 },
  controlBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.light.callControlBg,
  },
  controlBtnActive: { backgroundColor: Colors.dark.primary },
  controlLabel: { color: Colors.light.onMediaMuted, fontSize: 12, fontWeight: '600' },
  roundBtn: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtn: { backgroundColor: Colors.dark.primary },
  endBtn: { backgroundColor: Colors.light.dangerSolid },
  exitRow: { flexDirection: 'row', gap: 12 },
  leavePill: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: Colors.light.dangerSolid,
  },
  endAllPill: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: Colors.light.callDangerBg,
  },
  exitText: { color: Colors.light.onMedia, fontSize: 14, fontWeight: '700' },
});
