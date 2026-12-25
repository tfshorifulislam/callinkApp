import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Brand } from "@/constants/brand";
import { Colors, withAlpha } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useCall } from "@/providers/call-provider";

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function AudioCallOverlay() {
  const theme = useTheme();
  const {
    callState,
    peer,
    isMuted,
    isSpeakerOn,
    durationSeconds,
    endReason,
    error,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleSpeaker,
    dismissEnded,
  } = useCall();

  const peerName = peer?.name || peer?.username || "QMeet User";

  let statusLine = "";

  if (callState === "calling") statusLine = "Calling...";
  else if (callState === "ringing") statusLine = "Incoming audio call";
  else if (callState === "connecting") statusLine = "Connecting...";
  else if (callState === "connected")
    statusLine = formatDuration(durationSeconds);
  else if (callState === "ended") statusLine = endReason || "Call ended";

  const control = (
    name: string,
    icon: string,
    onPress: () => void,
    active = false,
  ) => (
    <View style={styles.controlItem}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        onPress={onPress}
        style={({ pressed }) => [
          styles.controlButton,
          { backgroundColor: active ? theme.primary : theme.backgroundElement },
          pressed && styles.pressed,
        ]}
      >
        <SymbolView
          name={{
            ios: icon as any,
            android:
              icon === "mic.fill"
                ? "mic"
                : icon === "mic.slash.fill"
                  ? "mic_off"
                  : icon === "speaker.wave.2.fill"
                    ? "volume_up"
                    : "volume_off",
            web:
              icon === "mic.fill"
                ? "mic"
                : icon === "mic.slash.fill"
                  ? "mic_off"
                  : icon === "speaker.wave.2.fill"
                    ? "volume_up"
                    : "volume_off",
          }}
          size={24}
          tintColor={active ? theme.primaryForeground : theme.text}
        />
      </Pressable>
      <Text style={[styles.label, { color: theme.textSecondary }]}>{name}</Text>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={styles.top}>
        <Text style={[styles.badge, { color: theme.primary }]}>
          {Brand.name.toUpperCase()}
        </Text>
        <Text style={[styles.callType, { color: theme.textSecondary }]}>
          Audio call
        </Text>
      </View>

      <View style={styles.center}>
        <View style={styles.avatarWrapper}>
          <View style={styles.avatarRing}>
            <AvatarBadge
              uri={peer?.avatarUrl ?? null}
              name={peerName}
              size={116}
            />
          </View>
        </View>

        <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>
          {peerName}
        </Text>

        {peer?.username ? (
          <Text style={[styles.handle, { color: theme.textSecondary }]}>
            @{peer.username}
          </Text>
        ) : null}

        <Text style={[styles.status, { color: theme.textSecondary }]}>
          {statusLine}
        </Text>

        {error ? (
          <Text style={[styles.error, { color: theme.error }]}>{error}</Text>
        ) : null}
      </View>

      <View style={styles.controls}>
        {callState === "ringing" ? (
          <View style={styles.incoming}>
            <View style={styles.controlItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Decline call"
                onPress={() => void rejectCall()}
                style={({ pressed }) => [
                  styles.roundButton,
                  styles.endButton,
                  pressed && styles.pressed,
                ]}
              >
                <SymbolView
                  name={{
                    ios: "phone.down.fill",
                    android: "call_end",
                    web: "call_end",
                  }}
                  size={28}
                  tintColor={Colors.light.onMedia}
                />
              </Pressable>
              <Text style={[styles.label, { color: theme.textSecondary }]}>
                Decline
              </Text>
            </View>

            <View style={styles.controlItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Accept call"
                onPress={() => void acceptCall()}
                style={({ pressed }) => [
                  styles.roundButton,
                  { backgroundColor: theme.primary },
                  pressed && styles.pressed,
                ]}
              >
                <SymbolView
                  name={{ ios: "phone.fill", android: "call", web: "call" }}
                  size={28}
                  tintColor={theme.primaryForeground}
                />
              </Pressable>
              <Text style={[styles.label, { color: theme.textSecondary }]}>
                Accept
              </Text>
            </View>
          </View>
        ) : callState === "ended" ? (
          <Pressable
            accessibilityRole="button"
            onPress={dismissEnded}
            style={[
              styles.dismiss,
              { backgroundColor: theme.backgroundElement },
            ]}
          >
            <Text style={[styles.dismissText, { color: theme.text }]}>
              Close
            </Text>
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
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="End call"
              onPress={() => void endCall()}
              style={({ pressed }) => [
                styles.roundButton,
                styles.endButton,
                styles.endCallButton,
                pressed && styles.pressed,
              ]}
            >
              <SymbolView
                name={{
                  ios: "phone.down.fill",
                  android: "call_end",
                  web: "call_end",
                }}
                size={28}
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
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 32,
    backgroundColor: Brand.colors.splashBackground,
  },
  top: {
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
  },
  badge: {
    color: Brand.colors.primary,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 2,
  },
  callType: {
    color: Colors.light.callSubtext,
    fontSize: 13,
    fontWeight: "500",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    paddingHorizontal: 16,
  },
  avatarWrapper: {
    marginBottom: 24,
  },
  avatarRing: {
    padding: 5,
    borderRadius: 100,
    borderWidth: 2,
    borderColor: withAlpha(Colors.light.primary, 0.35),
  },
  name: {
    color: Colors.light.onMedia,
    fontSize: 27,
    fontWeight: "700",
    marginTop: 8,
    textAlign: "center",
  },
  handle: {
    color: Colors.light.callSubtext,
    fontSize: 14,
  },
  status: {
    color: Colors.light.onMediaMuted,
    fontSize: 15,
    fontWeight: "500",
    marginTop: 8,
  },
  error: {
    color: Colors.light.callDangerText,
    fontSize: 13,
    textAlign: "center",
    marginTop: 8,
    maxWidth: 280,
  },
  controls: {
    alignItems: "center",
    paddingBottom: 12,
  },
  incoming: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    maxWidth: 260,
  },
  activeControls: {
    alignItems: "center",
    gap: 38,
    width: "100%",
  },
  secondaryRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 64,
  },
  controlItem: {
    alignItems: "center",
    gap: 12,
  },
  controlButton: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.light.callSurface,
  },
  activeButton: {
    backgroundColor: Brand.colors.primary,
  },
  roundButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  endCallButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
  },
  endButton: {
    backgroundColor: Colors.light.dangerSolid,
  },
  acceptButton: {
    backgroundColor: Brand.colors.primary,
  },
  label: {
    color: Colors.light.onMediaMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  dismiss: {
    paddingHorizontal: 36,
    paddingVertical: 15,
    borderRadius: 999,
    backgroundColor: Colors.light.callSurface,
  },
  dismissText: {
    color: Colors.light.onMedia,
    fontSize: 15,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },
});
