import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Brand } from "@/constants/brand";
import { Colors, withAlpha } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useCall } from "@/providers/call-provider";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { VideoView } from "./LiveKitVideoView";

type SymbolName = ComponentProps<typeof SymbolView>["name"];

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const getIconName = (icon: string): SymbolName => {
  const androidIcon =
    icon === "mic.fill"
      ? "mic"
      : icon === "mic.slash.fill"
        ? "mic_off"
        : icon === "speaker.wave.2.fill"
          ? "volume_up"
          : icon === "speaker.slash.fill"
            ? "volume_off"
            : icon === "video.fill"
              ? "videocam"
              : icon === "video.slash.fill"
                ? "videocam_off"
                : icon === "phone.down.fill"
                  ? "call_end"
                  : "cameraswitch";

  return {
    ios: icon as Extract<SymbolName, string> extends never ? never : any,
    android: androidIcon as any,
    web: androidIcon as any,
  };
};

export function VideoCallOverlay() {
  const theme = useTheme();
  const {
    callState,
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

  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const peerName = peer?.name || peer?.username || "QMeet User";

  const showRemoteVideo =
    callState === "connected" && Boolean(remoteVideoTrack);

  const showLocalPip =
    (callState === "connected" || callState === "connecting") &&
    isVideoEnabled &&
    Boolean(localVideoTrack);

  const pipSizeStyle = isLandscape
    ? styles.localPipLandscape
    : styles.localPipPortrait;

  let statusLine = "";

  if (callState === "calling") statusLine = "Calling (Video)...";
  else if (callState === "ringing") statusLine = "Incoming video call";
  else if (callState === "connecting") statusLine = "Connecting...";
  else if (callState === "connected") {
    statusLine = formatDuration(durationSeconds);
  } else if (callState === "ended") {
    statusLine = endReason || "Call ended";
  }

  const control = (
    name: string,
    icon: string,
    onPress: () => void,
    active = false,
    disabled = false,
    compact = false,
  ) => (
    <View style={styles.controlItem}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => [
          styles.controlButton,
          compact && styles.controlButtonCompact,
          active && styles.activeButton,
          disabled && styles.disabled,
          pressed && styles.pressed,
        ]}
      >
        <SymbolView
          name={getIconName(icon)}
          size={compact ? 20 : 22}
          tintColor={active ? theme.primaryForeground : theme.onMedia}
        />
      </Pressable>
      <Text style={[styles.label, compact && styles.labelCompact]}>{name}</Text>
    </View>
  );

  return (
    <View
      style={[
        styles.container,
        showRemoteVideo && styles.containerVideoActive,
        isLandscape && styles.containerLandscape,
      ]}
    >
      {showRemoteVideo && remoteVideoTrack ? (
        <VideoView
          style={StyleSheet.absoluteFill}
          videoTrack={remoteVideoTrack}
          objectFit="cover"
        />
      ) : null}

      {!showRemoteVideo ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.solidScrim]}
        />
      ) : null}

      <View
        style={[styles.top, showRemoteVideo ? styles.topVideoActive : undefined]}
      >
        {!showRemoteVideo ? (
          <Text style={styles.badge}>VIDEO CALL</Text>
        ) : (
          <View />
        )}

        {showLocalPip && localVideoTrack ? (
          <View style={[styles.localPip, pipSizeStyle]}>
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

      {!showRemoteVideo ? (
        <View style={styles.center}>
          <AvatarBadge
            uri={peer?.avatarUrl ?? null}
            name={peerName}
            size={isLandscape ? 78 : 108}
          />

          <Text style={styles.name} numberOfLines={1}>
            {peerName}
          </Text>

          {peer?.username ? (
            <Text style={styles.handle}>@{peer.username}</Text>
          ) : null}

          <Text style={styles.status}>{statusLine}</Text>

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      ) : null}

      <View
        style={[
          styles.controls,
          showRemoteVideo && styles.controlsVideoActive,
          isLandscape && styles.controlsLandscape,
        ]}
      >
        {showRemoteVideo ? (
          <View style={styles.bottomInfoRow}>
            <View style={styles.participantPill}>
              <View style={styles.liveDot} />
              <Text style={styles.participantPillName} numberOfLines={1}>
                {peerName}
              </Text>
              <Text style={styles.participantPillTime}>{statusLine}</Text>
            </View>
            {error ? (
              <View style={styles.videoErrorPill}>
                <Text style={styles.videoErrorText} numberOfLines={2}>
                  {error}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {callState === "ringing" ? (
          <View style={styles.incoming}>
            <View style={styles.controlItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Decline call"
                onPress={() => void rejectCall()}
                style={[styles.roundButton, styles.endButton]}
              >
                <SymbolView
                  name={getIconName("phone.down.fill")}
                  size={26}
                  tintColor={Colors.light.onMedia}
                />
              </Pressable>
              <Text style={styles.label}>Decline</Text>
            </View>

            <View style={styles.controlItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Accept video call"
                onPress={() => void acceptCall()}
                style={[styles.roundButton, styles.acceptButton]}
              >
                <SymbolView
                  name={getIconName("video.fill")}
                  size={26}
                  tintColor={Brand.colors.primaryForegroundDark}
                />
              </Pressable>
              <Text style={styles.label}>Accept</Text>
            </View>
          </View>
        ) : callState === "ended" ? (
          <Pressable
            accessibilityRole="button"
            onPress={dismissEnded}
            style={styles.dismiss}
          >
            <Text style={styles.dismissText}>Close</Text>
          </Pressable>
        ) : showRemoteVideo ? (
          <View style={styles.videoControlDock}>
            {control(
              isMuted ? "Unmute" : "Mute",
              isMuted ? "mic.slash.fill" : "mic.fill",
              () => void toggleMute(),
              isMuted,
              false,
              true,
            )}

            {control(
              "Speaker",
              isSpeakerOn ? "speaker.wave.2.fill" : "speaker.slash.fill",
              () => void toggleSpeaker(),
              isSpeakerOn,
              false,
              true,
            )}

            {control(
              "Camera",
              isVideoEnabled ? "video.fill" : "video.slash.fill",
              () => void toggleVideo(),
              isVideoEnabled,
              false,
              true,
            )}

            {isVideoEnabled
              ? control(
                  "Flip",
                  "arrow.triangle.2.circlepath.camera",
                  () => void switchCamera(),
                  false,
                  false,
                  true,
                )
              : null}

            <View style={styles.controlItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="End call"
                onPress={() => void endCall()}
                style={({ pressed }) => [
                  styles.controlButton,
                  styles.controlButtonCompact,
                  styles.endButton,
                  pressed && styles.pressed,
                ]}
              >
                <SymbolView
                  name={getIconName("phone.down.fill")}
                  size={20}
                  tintColor={Colors.light.onMedia}
                />
              </Pressable>
              <Text style={[styles.label, styles.labelCompact]}>End</Text>
            </View>
          </View>
        ) : (
          <View
            style={[
              styles.activeControls,
              isLandscape && styles.activeControlsLandscape,
            ]}
          >
            <View style={styles.secondaryRow}>
              {control(
                isMuted ? "Unmute" : "Mute",
                isMuted ? "mic.slash.fill" : "mic.fill",
                () => void toggleMute(),
                isMuted,
              )}

              {control(
                "Speaker",
                isSpeakerOn ? "speaker.wave.2.fill" : "speaker.slash.fill",
                () => void toggleSpeaker(),
                isSpeakerOn,
              )}

              {control(
                "Camera",
                isVideoEnabled ? "video.fill" : "video.slash.fill",
                () => void toggleVideo(),
                isVideoEnabled,
                callState !== "connected",
              )}

              {isVideoEnabled
                ? control(
                    "Flip",
                    "arrow.triangle.2.circlepath.camera",
                    () => void switchCamera(),
                    false,
                    callState !== "connected",
                  )
                : null}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="End call"
              onPress={() => void endCall()}
              style={[styles.roundButton, styles.endButton]}
            >
              <SymbolView
                name={getIconName("phone.down.fill")}
                size={26}
                tintColor={Colors.light.onMedia}
              />
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 28,
    backgroundColor: Brand.colors.splashBackground,
  },
  containerVideoActive: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
  },
  containerLandscape: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 10,
  },
  solidScrim: {
    backgroundColor: Brand.colors.splashBackground,
  },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    minHeight: 150,
  },
  topVideoActive: {
    minHeight: 0,
  },
  badge: {
    color: Colors.light.onMedia,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
    backgroundColor: Colors.light.callControlBg,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: "hidden",
  },
  localPip: {
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: withAlpha(Colors.light.onMedia, 0.28),
    backgroundColor: Colors.light.callSurface,
  },
  localPipPortrait: {
    width: 92,
    height: 130,
  },
  localPipLandscape: {
    width: 128,
    height: 86,
  },
  localPipVideo: {
    width: "100%",
    height: "100%",
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    paddingHorizontal: 16,
  },
  name: {
    color: Colors.light.onMedia,
    fontSize: 25,
    fontWeight: "700",
    marginTop: 16,
    textAlign: "center",
  },
  handle: {
    color: Colors.light.callSubtext,
    fontSize: 14,
  },
  status: {
    color: Brand.colors.primary,
    fontSize: 15,
    fontWeight: "600",
    marginTop: 5,
  },
  error: {
    color: Colors.light.callDangerText,
    fontSize: 13,
    textAlign: "center",
    marginTop: 6,
    maxWidth: 280,
  },
  controls: {
    paddingBottom: 12,
    alignItems: "center",
  },
  controlsVideoActive: {
    paddingBottom: 0,
    gap: 10,
  },
  controlsLandscape: {
    paddingBottom: 0,
  },
  bottomInfoRow: {
    width: "100%",
    alignItems: "flex-start",
    gap: 6,
  },
  participantPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: "85%",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: withAlpha(Colors.light.onPrimaryStrong, 0.74),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.light.callBorder,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: Brand.colors.primary,
  },
  participantPillName: {
    color: Colors.light.onMedia,
    fontSize: 13,
    fontWeight: "700",
    flexShrink: 1,
  },
  participantPillTime: {
    color: Brand.colors.primary,
    fontSize: 12,
    fontWeight: "700",
  },
  videoErrorPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: Colors.light.callDangerBg,
  },
  videoErrorText: {
    color: Colors.light.callDangerText,
    fontSize: 12,
    fontWeight: "600",
  },
  videoControlDock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    flexWrap: "wrap",
    gap: 10,
    width: "100%",
    maxWidth: 460,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 24,
    backgroundColor: withAlpha(Colors.light.onPrimaryStrong, 0.84),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.light.callBorder,
  },
  incoming: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    width: "100%",
    maxWidth: 280,
  },
  activeControls: {
    alignItems: "center",
    gap: 28,
    width: "100%",
    paddingVertical: 22,
    paddingHorizontal: 18,
    borderRadius: 28,
    backgroundColor: withAlpha(Colors.light.callSurface, 0.94),
  },
  activeControlsLandscape: {
    gap: 14,
    paddingVertical: 12,
  },
  secondaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    width: "100%",
    gap: 12,
    flexWrap: "wrap",
  },
  controlItem: {
    alignItems: "center",
    gap: 6,
  },
  controlButton: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(Colors.light.onMedia, 0.16),
  },
  controlButtonCompact: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  activeButton: {
    backgroundColor: Brand.colors.primary,
  },
  disabled: {
    opacity: 0.45,
  },
  roundButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  endButton: {
    backgroundColor: Colors.light.dangerSolid,
  },
  acceptButton: {
    backgroundColor: Brand.colors.primary,
  },
  label: {
    color: Colors.light.onMedia,
    fontSize: 12,
    fontWeight: "600",
  },
  labelCompact: {
    fontSize: 11,
  },
  dismiss: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: Colors.light.callControlBg,
  },
  dismissText: {
    color: Colors.light.onMedia,
    fontSize: 15,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.8,
  },
});
