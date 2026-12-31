import * as Clipboard from "expo-clipboard";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import QRCode from "react-native-qrcode-svg";
import ViewShot, { type ViewShotRef } from "react-native-view-shot";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Colors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { buildProfileShareUrl } from "@/utils/profile-share";

const SHEET_INITIAL_OFFSET = 420;
const SWIPE_DISMISS_DISTANCE = 80;
const SWIPE_DISMISS_VELOCITY = 0.65;

type ShareProfileModalProps = {
  visible: boolean;
  userId?: string;
  username?: string;
  name: string;
  avatarUrl: string | null;
  onClose: () => void;
};

export function ShareProfileModal({
  visible,
  userId,
  username,
  name,
  avatarUrl,
  onClose,
}: ShareProfileModalProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qrRef = useRef<ViewShotRef>(null);
  const [translateY] = useState(() => new Animated.Value(SHEET_INITIAL_OFFSET));
  const [backdropOpacity] = useState(() => new Animated.Value(0));

  const cleanUsername = username?.trim().replace(/^@/, "") ?? "";
  const url = useMemo(
    () =>
      buildProfileShareUrl({
        userId,
        username: cleanUsername,
        name,
        avatarUrl,
      }),
    [userId, cleanUsername, name, avatarUrl],
  );

  const compact = height < 720 || width < 380;
  const qrSize = Math.max(120, Math.min(240, width - 112, height - 350));
  const avatarSize = compact ? 60 : 72;
  const qrFrame = qrSize + 24;

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!visible) return;
    translateY.setValue(SHEET_INITIAL_OFFSET);
    backdropOpacity.setValue(0);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        damping: 26,
        stiffness: 290,
        mass: 0.9,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, translateY, backdropOpacity]);

  const animateClose = useCallback(() => {
    setCopied(false);
    setDownloading(false);
    setSharing(false);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SHEET_INITIAL_OFFSET,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => onClose());
  }, [backdropOpacity, onClose, translateY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy > 0) {
            translateY.setValue(gesture.dy);
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (
            gesture.dy > SWIPE_DISMISS_DISTANCE ||
            gesture.vy > SWIPE_DISMISS_VELOCITY
          ) {
            animateClose();
            return;
          }
          Animated.spring(translateY, {
            toValue: 0,
            damping: 26,
            stiffness: 300,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateY, {
            toValue: 0,
            damping: 26,
            stiffness: 300,
            useNativeDriver: true,
          }).start();
        },
      }),
    [animateClose, translateY],
  );

  const handleCopyUsername = async () => {
    if (!cleanUsername) return;
    try {
      await Clipboard.setStringAsync(cleanUsername);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      Alert.alert(
        "Couldn't copy username",
        "Please copy the username manually.",
      );
    }
  };

  const handleDownload = async () => {
    if (!url || downloading) return;
    if (Platform.OS === "web") {
      Alert.alert(
        "Download unavailable",
        "Saving images isn't supported in the browser.",
      );
      return;
    }

    setDownloading(true);
    try {
      const permission = await requestPermissionsAsync();
      if (!permission.granted || permission.accessPrivileges === "none") {
        Alert.alert(
          "Permission required",
          "Allow access to your photos to save the QR code.",
        );
        return;
      }

      const uri = await qrRef.current?.capture();
      if (!uri) {
        throw new Error("QR code capture failed");
      }
      await Asset.create(uri);
      Alert.alert("Saved", "The QR code was saved to your photos.");
    } catch {
      Alert.alert(
        "Couldn't save",
        "Please try again or share the profile instead.",
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleShare = async () => {
    if (!url || sharing) return;
    setSharing(true);
    try {
      await Share.share({
        message: `@${cleanUsername}\n${url}`,
        url,
      });
    } catch {
      // The native share sheet can resolve without a success callback.
    } finally {
      setSharing(false);
      animateClose();
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="none"
      transparent
      statusBarTranslucent
      onRequestClose={animateClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: theme.backdropLight,
              opacity: backdropOpacity,
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={animateClose}
            accessibilityRole="button"
            accessibilityLabel="Close share profile"
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.card,
              borderTopColor: theme.border,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              paddingHorizontal: Math.max(insets.left, 16),
              paddingRight: Math.max(insets.right, 16),
              transform: [{ translateY }],
            },
          ]}
        >
          <View style={styles.handleWrap} {...panResponder.panHandlers}>
            <View
              style={[styles.handle, { backgroundColor: theme.sheetHandle }]}
            />
          </View>

          <View style={styles.sheetContent}>
            {url ? (
              <ViewShot ref={qrRef} style={[styles.qrCapture, { width: qrFrame, height: qrFrame }]}>
                <View
                  style={styles.qrBackground}
                  accessible
                  accessibilityLabel={`QR code for ${name}`}
                >
                  <QRCode
                    value={url}
                    size={qrSize}
                    color={Colors.light.text}
                    backgroundColor={Colors.light.card}
                    quietZone={4}
                  />
                </View>
              </ViewShot>
            ) : (
              <View style={[styles.qrCapture, styles.qrEmpty, { width: qrFrame, height: qrFrame }]}>
                <Text
                  numberOfLines={2}
                  style={[styles.qrEmptyText, { color: theme.textSecondary }]}
                >
                  Profile link unavailable
                </Text>
              </View>
            )}

            <View style={[styles.avatarWrap, { marginTop: compact ? 12 : 16 }]}>
              <AvatarBadge uri={avatarUrl} name={name} size={avatarSize} />
            </View>

            <Text
              numberOfLines={1}
              style={[styles.name, { color: theme.text }]}
            >
              {name}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.username, { color: theme.textSecondary }]}
            >
              @{cleanUsername}
            </Text>

            <Pressable
              disabled={!cleanUsername}
              onPress={() => void handleCopyUsername()}
              style={({ pressed }) => [
                styles.copyButton,
                {
                  backgroundColor: copied ? theme.success : theme.primary,
                  borderColor: copied ? theme.success : theme.primary,
                },
                !cleanUsername && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.copyText,
                  { color: copied ? theme.onMedia : theme.primaryForeground },
                ]}
              >
                {copied ? "Copied" : "Copy Username"}
              </Text>
            </Pressable>

            <View style={styles.actionsRow}>
              <Pressable
                disabled={downloading || !url}
                onPress={() => void handleDownload()}
                style={({ pressed }) => [
                  styles.actionButton,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.subtleBorder,
                  },
                  (downloading || !url) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {downloading ? (
                  <ActivityIndicator size="small" color={theme.text} />
                ) : (
                  <>
                    <SymbolView
                      name={{
                        ios: "arrow.down.to.line",
                        android: "download",
                        web: "download",
                      }}
                      size={16}
                      tintColor={theme.text}
                    />
                    <Text style={[styles.actionText, { color: theme.text }]}>
                      Download
                    </Text>
                  </>
                )}
              </Pressable>

              <Pressable
                disabled={sharing || !url}
                onPress={() => void handleShare()}
                style={({ pressed }) => [
                  styles.actionButton,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.subtleBorder,
                  },
                  (sharing || !url) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {sharing ? (
                  <ActivityIndicator size="small" color={theme.text} />
                ) : (
                  <>
                    <SymbolView
                      name={{
                        ios: "square.and.arrow.up",
                        android: "share",
                        web: "share",
                      }}
                      size={16}
                      tintColor={theme.text}
                    />
                    <Text style={[styles.actionText, { color: theme.text }]}>
                      Share
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingTop: 10,
    width: "100%",
  },
  sheetContent: {
    alignItems: "center",
    paddingBottom: 4,
  },
  handleWrap: {
    alignItems: "center",
    paddingBottom: 12,
    paddingTop: 10,
  },
  handle: {
    borderRadius: 999,
    height: 4,
    width: 40,
  },
  qrCapture: {
    backgroundColor: Colors.light.card,
    borderRadius: 20,
    overflow: "hidden",
  },
  qrBackground: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    padding: 12,
  },
  qrEmpty: {
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  qrEmptyText: {
    fontSize: 14,
    textAlign: "center",
  },
  avatarWrap: {
    alignItems: "center",
  },
  name: {
    fontSize: 19,
    fontWeight: "700",
    letterSpacing: -0.3,
    marginTop: 10,
  },
  username: {
    fontSize: 14,
    marginTop: 2,
  },
  copyButton: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    height: 42,
    justifyContent: "center",
    marginTop: 16,
    width: "100%",
  },
  copyText: {
    fontSize: 14,
    fontWeight: "600",
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
    width: "100%",
  },
  actionButton: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 8,
  },
  actionText: {
    fontSize: 13,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.5,
  },
});