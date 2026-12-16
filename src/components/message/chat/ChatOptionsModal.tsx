import {
  Ban,
  Flag,
  History,
  Phone,
  Timer,
  Video,
  type LucideIcon,
} from 'lucide-react-native';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';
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

type MenuRowConfig = {
  key: string;
  label: string;
  subtitle?: string;
  Icon: LucideIcon;
  iconColor: string;
  iconBg: string;
  labelColor: string;
  disabled?: boolean;
  onPress: () => void;
};

const MENU_MARGIN = 12;
const MENU_GAP = 8;

/**
 * Anchored three-dot options menu for the conversation header. Clamped to the
 * current window and safe-area insets with a scrollable body so all six
 * actions remain reachable without overflowing small screens.
 */
export function ChatOptionsModal({
  visible,
  anchor,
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
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  const menuWidth = Math.min(264, Math.max(200, windowWidth - MENU_MARGIN * 2));
  const effectiveAnchor = anchor ?? {
    x: windowWidth - MENU_MARGIN - 34,
    y: insets.top + 10,
    width: 34,
    height: 34,
  };

  const menuLeft = Math.min(
    Math.max(effectiveAnchor.x + effectiveAnchor.width - menuWidth, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowWidth - menuWidth - MENU_MARGIN)
  );
  const minTop = insets.top + 8;
  const bottomLimit = windowHeight - Math.max(insets.bottom, MENU_MARGIN) - 8;
  const maxMenuHeight = Math.max(160, bottomLimit - minTop);
  const rawTop = effectiveAnchor.y + effectiveAnchor.height + MENU_GAP;
  const menuTop = Math.min(
    Math.max(rawTop, minTop),
    Math.max(minTop, bottomLimit - Math.min(360, maxMenuHeight))
  );

  const callDisabled = !canStartCall || callBusy;
  const callDisabledHint = callBusy
    ? 'Call in progress'
    : !canStartCall
      ? 'Unavailable right now'
      : undefined;

  const sections: MenuRowConfig[][] = [
    [
      {
        key: 'call-history',
        label: 'Call History',
        Icon: History,
        iconColor: theme.text,
        iconBg: theme.backgroundElement,
        labelColor: theme.text,
        onPress: () => {
          onClose();
          onOpenCallHistory();
        },
      },
      {
        key: 'disappearing',
        label: 'Disappearing Messages',
        subtitle: canChangeDisappearing
          ? disappearingSummary
          : `${disappearingSummary} · Admin only`,
        Icon: Timer,
        iconColor: disappearingActive ? Brand.colors.primaryRing : theme.text,
        iconBg: disappearingActive ? theme.brandSoft : theme.backgroundElement,
        labelColor: theme.text,
        disabled: !canChangeDisappearing,
        onPress: () => {
          onClose();
          onOpenDisappearing();
        },
      },
    ],
    [
      {
        key: 'video-call',
        label: 'Video Call',
        subtitle: callDisabledHint,
        Icon: Video,
        iconColor: Brand.colors.primaryRing,
        iconBg: theme.brandSoft,
        labelColor: theme.text,
        disabled: callDisabled,
        onPress: () => {
          onClose();
          onStartVideoCall();
        },
      },
      {
        key: 'audio-call',
        label: 'Audio Call',
        subtitle: callDisabledHint,
        Icon: Phone,
        iconColor: Brand.colors.primaryRing,
        iconBg: theme.brandSoft,
        labelColor: theme.text,
        disabled: callDisabled,
        onPress: () => {
          onClose();
          onStartAudioCall();
        },
      },
    ],
    [
      {
        key: 'block-user',
        label: blockBusy
          ? 'Updating…'
          : isBlockedByMe
            ? 'Unblock User'
            : 'Block User',
        subtitle: !isPrivateChat ? 'Direct chats only' : undefined,
        Icon: Ban,
        iconColor: theme.error,
        iconBg: theme.backgroundElement,
        labelColor: theme.error,
        disabled: !isPrivateChat || blockBusy,
        onPress: () => {
          onClose();
          onToggleBlock();
        },
      },
      {
        key: 'report-user',
        label: 'Report User',
        subtitle: !isPrivateChat ? 'Direct chats only' : undefined,
        Icon: Flag,
        iconColor: theme.error,
        iconBg: theme.backgroundElement,
        labelColor: theme.error,
        disabled: !isPrivateChat || !hasReportTarget,
        onPress: () => {
          onClose();
          onOpenReport();
        },
      },
    ],
  ];

  return (
    <Modal
      visible
      animationType="fade"
      transparent
      onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close conversation options"
        />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
              left: menuLeft,
              top: menuTop,
              width: menuWidth,
              maxHeight: bottomLimit - menuTop,
            },
          ]}>
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            {sections.map((group, groupIdx) => (
              <View key={`group-${groupIdx}`}>
                {groupIdx > 0 ? (
                  <View
                    style={[
                      styles.divider,
                      { backgroundColor: theme.border },
                    ]}
                  />
                ) : null}
                <View style={styles.sectionPad}>
                  {group.map((item) => {
                    const { Icon } = item;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        accessibilityState={{ disabled: Boolean(item.disabled) }}
                        disabled={item.disabled}
                        onPress={item.onPress}
                        style={({ pressed }) => [
                          styles.row,
                          item.disabled && styles.rowDisabled,
                          pressed && !item.disabled
                            ? { backgroundColor: theme.backgroundElement }
                            : null,
                        ]}>
                        <View
                          style={[
                            styles.iconBadge,
                            { backgroundColor: item.iconBg },
                          ]}>
                          <Icon size={17} color={item.iconColor} strokeWidth={2.1} />
                        </View>
                        <View style={styles.labelCol}>
                          <Text
                            numberOfLines={1}
                            style={[styles.rowLabel, { color: item.labelColor }]}>
                            {item.label}
                          </Text>
                          {item.subtitle ? (
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.rowSub,
                                { color: theme.textSecondary },
                              ]}>
                              {item.subtitle}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.22)',
    flex: 1,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'absolute',
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.18,
        shadowRadius: 18,
      },
      android: {
        elevation: 10,
      },
      default: {},
    }),
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  iconBadge: {
    alignItems: 'center',
    borderRadius: 9,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  labelCol: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  row: {
    alignItems: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 11,
    minHeight: 46,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  rowDisabled: {
    opacity: 0.45,
  },
  rowLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  rowSub: {
    fontSize: 11,
    fontWeight: '500',
  },
  sectionPad: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
});
