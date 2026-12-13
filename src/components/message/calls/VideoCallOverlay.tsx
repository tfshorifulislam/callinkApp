import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Brand } from "@/constants/brand";
import { useCall } from "@/providers/call-provider";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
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

  const peerName = peer?.name || peer?.username || "QMeet User";

  const showRemoteVideo =
    callState === "connected" && Boolean(remoteVideoTrack);

  const showLocalPip =
    (callState === "connected" || callState === "connecting") &&
    isVideoEnabled &&
    Boolean(localVideoTrack);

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
  ) => (
    <View style={styles.controlItem}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => [
          styles.controlButton,
          active && styles.activeButton,
          disabled && styles.disabled,
          pressed && styles.pressed,
        ]}
      >
        <SymbolView
          name={getIconName(icon)}
          size={22}
          tintColor={active ? "#17232C" : "#FFFFFF"}
        />
      </Pressable>
      <Text style={styles.label}>{name}</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {showRemoteVideo && remoteVideoTrack ? (
        <VideoView
          style={StyleSheet.absoluteFill}
          videoTrack={remoteVideoTrack}
          objectFit="cover"
        />
      ) : null}

      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          showRemoteVideo ? styles.videoScrim : styles.solidScrim,
        ]}
      />

      <View style={styles.top}>
        <Text style={styles.badge}>VIDEO CALL</Text>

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

      <View style={styles.center}>
        {!showRemoteVideo ? (
          <AvatarBadge
            uri={peer?.avatarUrl ?? null}
            name={peerName}
            size={108}
          />
        ) : null}

        <Text style={styles.name} numberOfLines={1}>
          {peerName}
        </Text>

        {peer?.username ? (
          <Text style={styles.handle}>@{peer.username}</Text>
        ) : null}

        <Text style={styles.status}>{statusLine}</Text>

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>

      <View style={styles.controls}>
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
                  tintColor="#FFFFFF"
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
        ) : (
          <View style={styles.activeControls}>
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
                tintColor="#FFFFFF"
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
  solidScrim: {
    backgroundColor: Brand.colors.splashBackground,
  },
  videoScrim: {
    backgroundColor: "rgba(0,0,0,0.28)",
  },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    minHeight: 150,
  },
  badge: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: "hidden",
  },
  localPip: {
    width: 112,
    height: 158,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
    backgroundColor: "#202C33",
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
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "700",
    marginTop: 16,
    textAlign: "center",
  },
  handle: {
    color: "#AEBAC1",
    fontSize: 14,
  },
  status: {
    color: "#BFD535",
    fontSize: 15,
    fontWeight: "600",
    marginTop: 5,
  },
  error: {
    color: "#FCA5A5",
    fontSize: 13,
    textAlign: "center",
    marginTop: 6,
    maxWidth: 280,
  },
  controls: {
    paddingBottom: 12,
    alignItems: "center",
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
    backgroundColor: "rgba(32,44,51,0.94)",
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
    gap: 8,
  },
  controlButton: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#35434B",
  },
  activeButton: {
    backgroundColor: "#BFD535",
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
    backgroundColor: "#EA4335",
  },
  acceptButton: {
    backgroundColor: "#BFD535",
  },
  label: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  dismiss: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  dismissText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.8,
  },
});
