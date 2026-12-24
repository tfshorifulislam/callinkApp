import {
  Ban,
  Flag,
  History,
  Phone,
  Timer,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';

export type ChatOptionsAnchor = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type ChatOptionsModalProps = {
  visible: boolean;
  anchor: ChatOptionsAnchor | null;
  isPrivateChat: boolean;
  canStartCall: boolean;
  callBusy: boolean;
  canChangeDisappearing: boolean;
  disappearingSummary: string;
  disappearingActive: boolean;
  isBlockedByMe: boolean;
  blockBusy: boolean;
  hasReportTarget: boolean;
  onClose: () => void;
  onOpenCallHistory: () => void;
  onOpenDisappearing: () => void;
  onStartVideoCall: () => void;
  onStartAudioCall: () => void;
  onToggleBlock: () => void;
  onOpenReport: () => void;
};

type MenuCardConfig = {
  key: string;
  label: string;
  subtitle?: string;
  Icon: LucideIcon;
  iconColor: string;
  iconBg: string;
  labelColor: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

const SHEET_INITIAL_OFFSET = 520;
const SWIPE_DISMISS_DISTANCE = 76;
const SWIPE_DISMISS_VELOCITY = 0.65;

/**
 * Bottom-sheet options menu for the conversation screen header.
 * Preserves all call, disappearing-message, block, and report actions
 * with safe-area padding, swipe-down dismissal, and scroll fallback.
 */
export function ChatOptionsModal({
  visible,
  isPrivateChat,
  canStartCall,
  callBusy,
  canChangeDisappearing,
  disappearingSummary,
  disappearingActive,
  isBlockedByMe,
  blockBusy,
  hasReportTarget,
  onClose,
  onOpenCallHistory,
  onOpenDisappearing,
  onStartVideoCall,
  onStartAudioCall,
  onToggleBlock,
  onOpenReport,
}: ChatOptionsModalProps) {
  const theme = useTheme();
  const isDark = useColorScheme() === 'dark';
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [renderedVisible, setRenderedVisible] = useState(visible);
  const [translateY] = useState(() => new Animated.Value(SHEET_INITIAL_OFFSET));
  const [backdropOpacity] = useState(() => new Animated.Value(0));

  if (visible && !renderedVisible) {
    setRenderedVisible(true);
  }

  useEffect(() => {
    if (visible) {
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
    } else if (renderedVisible) {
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
      ]).start(() => {
        setRenderedVisible(false);
      });
    }
  }, [visible, renderedVisible, translateY, backdropOpacity]);

  const animateClose = useCallback(() => {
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
    ]).start(() => {
      setRenderedVisible(false);
      onClose();
    });
  }, [backdropOpacity, onClose, translateY]);

  const runAction = useCallback(
    (callback: () => void) => {
      animateClose();
      callback();
    },
    [animateClose],
  );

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

  const sheetBg = isDark ? '#131518' : theme.card;
  const optionBg = isDark ? '#1B1E23' : theme.backgroundElement;
  const optionBorder = isDark
    ? 'rgba(255, 255, 255, 0.08)'
    : 'rgba(15, 23, 42, 0.08)';
  const iconBadgeBg = isDark
    ? 'rgba(255, 255, 255, 0.06)'
    : 'rgba(15, 23, 42, 0.06)';
  const destructiveBg = isDark
    ? 'rgba(239, 68, 68, 0.10)'
    : 'rgba(220, 38, 38, 0.07)';
  const destructiveBorder = isDark
    ? 'rgba(239, 68, 68, 0.28)'
    : 'rgba(220, 38, 38, 0.22)';
  const destructiveBadgeBg = isDark
    ? 'rgba(239, 68, 68, 0.18)'
    : 'rgba(220, 38, 38, 0.12)';

  const callDisabled = !canStartCall || callBusy;
  const callDisabledHint = callBusy
    ? 'Call in progress'
    : !canStartCall
      ? 'Unavailable right now'
      : undefined;

  const cards: MenuCardConfig[] = [
    {
      key: 'call-history',
      label: 'Call History',
      subtitle: 'View recent voice and video calls',
      Icon: History,
      iconColor: theme.text,
      iconBg: iconBadgeBg,
      labelColor: theme.text,
      onPress: () => runAction(onOpenCallHistory),
    },
    {
      key: 'disappearing',
      label: 'Disappearing Messages',
      subtitle: canChangeDisappearing
        ? disappearingSummary
        : `${disappearingSummary} · Admin only`,
      Icon: Timer,
      iconColor: disappearingActive ? Brand.colors.primaryRing : theme.text,
      iconBg: disappearingActive ? theme.brandSoft : iconBadgeBg,
      labelColor: theme.text,
      disabled: !canChangeDisappearing,
      onPress: () => runAction(onOpenDisappearing),
    },
    {
      key: 'video-call',
      label: 'Video Call',
      subtitle: callDisabledHint ?? 'Start an encrypted video call',
      Icon: Video,
      iconColor: Brand.colors.primaryRing,
      iconBg: theme.brandSoft,
      labelColor: theme.text,
      disabled: callDisabled,
      onPress: () => runAction(onStartVideoCall),
    },
    {
      key: 'audio-call',
      label: 'Audio Call',
      subtitle: callDisabledHint ?? 'Start an encrypted voice call',
      Icon: Phone,
      iconColor: Brand.colors.primaryRing,
      iconBg: theme.brandSoft,
      labelColor: theme.text,
      disabled: callDisabled,
      onPress: () => runAction(onStartAudioCall),
    },
    {
      key: 'block-user',
      label: blockBusy
        ? 'Updating…'
        : isBlockedByMe
          ? 'Unblock User'
          : 'Block User',
      subtitle: !isPrivateChat
        ? 'Direct chats only'
        : isBlockedByMe
          ? 'Allow messages and calls again'
          : 'Stop receiving messages and calls',
      Icon: Ban,
      iconColor: theme.error,
      iconBg: destructiveBadgeBg,
      labelColor: theme.error,
      destructive: true,
      disabled: !isPrivateChat || blockBusy,
      onPress: () => runAction(onToggleBlock),
    },
    {
      key: 'report-user',
      label: 'Report User',
      subtitle: !isPrivateChat
        ? 'Direct chats only'
        : 'Report spam or abusive behavior',
      Icon: Flag,
      iconColor: theme.error,
      iconBg: destructiveBadgeBg,
      labelColor: theme.error,
      destructive: true,
      disabled: !isPrivateChat || !hasReportTarget,
      onPress: () => runAction(onOpenReport),
    },
  ];

  const maxSheetHeight = Math.max(280, windowHeight - Math.max(insets.top, 16) - 24);

  return (
    <Modal
      visible={renderedVisible}
      animationType="none"
      transparent
      statusBarTranslucent
      onRequestClose={animateClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            { opacity: backdropOpacity },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={animateClose}
            accessibilityRole="button"
            accessibilityLabel="Close conversation options"
          />
        </Animated.View>

        {renderedVisible ? (
          <Animated.View
            {...panResponder.panHandlers}
            style={[
              styles.sheet,
              {
                backgroundColor: sheetBg,
                borderColor: optionBorder,
                maxHeight: maxSheetHeight,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
                transform: [{ translateY }],
              },
            ]}
          >
            <View style={styles.handleWrap}>
              <View
                style={[
                  styles.handle,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.24)'
                      : 'rgba(15, 23, 42, 0.2)',
                  },
                ]}
              />
            </View>

            <View style={styles.headerRow}>
              <Text
                numberOfLines={1}
                style={[styles.title, { color: theme.text }]}
              >
                Conversation options
              </Text>
              <Pressable
                onPress={animateClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close conversation options"
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: iconBadgeBg },
                  pressed && styles.pressed,
                ]}
              >
                <X size={16} color={theme.textSecondary} strokeWidth={2.2} />
              </Pressable>
            </View>

            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.cardsList}
            >
              {cards.map((item) => {
                const { Icon } = item;
                const isDestructive = Boolean(item.destructive);
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ disabled: Boolean(item.disabled) }}
                    disabled={item.disabled}
                    onPress={item.onPress}
                    style={({ pressed }) => [
                      styles.optionCard,
                      {
                        backgroundColor: isDestructive
                          ? destructiveBg
                          : optionBg,
                        borderColor: isDestructive
                          ? destructiveBorder
                          : optionBorder,
                      },
                      item.disabled && styles.rowDisabled,
                      pressed && !item.disabled && styles.optionPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.iconBadge,
                        { backgroundColor: item.iconBg },
                      ]}
                    >
                      <Icon size={18} color={item.iconColor} strokeWidth={2} />
                    </View>
                    <View style={styles.labelCol}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowLabel, { color: item.labelColor }]}
                      >
                        {item.label}
                      </Text>
                      {item.subtitle ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.rowSub,
                            { color: theme.textSecondary },
                          ]}
                        >
                          {item.subtitle}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handleWrap: {
    alignItems: 'center',
    paddingBottom: 12,
    paddingTop: 2,
  },
  handle: {
    borderRadius: 999,
    height: 4,
    width: 38,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    marginBottom: 14,
    paddingHorizontal: 4,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  cardsList: {
    gap: 10,
    paddingBottom: 4,
  },
  optionCard: {
    alignItems: 'center',
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 13,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  pressed: {
    opacity: 0.65,
  },
  rowDisabled: {
    opacity: 0.45,
  },
  iconBadge: {
    alignItems: 'center',
    borderRadius: 11,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  labelCol: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  rowLabel: {
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  rowSub: {
    fontSize: 12,
    fontWeight: '400',
  },
});
