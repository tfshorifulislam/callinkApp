import { SymbolView } from 'expo-symbols';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';

// Mirrors the backend's authoritative bounds (conversations.validation):
// whole seconds, 30s minimum, 365 days maximum; null means off. The
// backend re-validates every submission — these constants only drive
// client-side validation/UX.
export const DISAPPEARING_MIN_SECONDS = 30;
export const DISAPPEARING_MAX_SECONDS = 31_536_000;

export const DISAPPEARING_PRESETS: {
  label: string;
  ttlSeconds: number | null;
}[] = [
  { label: 'Off', ttlSeconds: null },
  { label: '30 Seconds', ttlSeconds: 30 },
  { label: '1 Minute', ttlSeconds: 60 },
  { label: '5 Minutes', ttlSeconds: 300 },
  { label: '10 Minutes', ttlSeconds: 600 },
  { label: '30 Minutes', ttlSeconds: 1800 },
  { label: '1 Hour', ttlSeconds: 3600 },
  { label: '6 Hours', ttlSeconds: 21600 },
  { label: '12 Hours', ttlSeconds: 43200 },
  { label: '24 Hours', ttlSeconds: 86400 },
  { label: '7 Days', ttlSeconds: 604800 },
  { label: '30 Days', ttlSeconds: 2592000 },
];

const DISAPPEARING_CUSTOM_UNITS = [
  { label: 'Seconds', multiplier: 1 },
  { label: 'Minutes', multiplier: 60 },
  { label: 'Hours', multiplier: 3600 },
  { label: 'Days', multiplier: 86400 },
];

export function formatDisappearingDuration(
  ttlSeconds: number | null | undefined
): string {
  if (!ttlSeconds) return 'Off';
  if (ttlSeconds % 86400 === 0) {
    const value = ttlSeconds / 86400;
    return `${value} ${value === 1 ? 'Day' : 'Days'}`;
  }
  if (ttlSeconds % 3600 === 0) {
    const value = ttlSeconds / 3600;
    return `${value} ${value === 1 ? 'Hour' : 'Hours'}`;
  }
  if (ttlSeconds % 60 === 0) {
    const value = ttlSeconds / 60;
    return `${value} ${value === 1 ? 'Minute' : 'Minutes'}`;
  }
  return `${ttlSeconds} ${ttlSeconds === 1 ? 'Second' : 'Seconds'}`;
}

export type DisappearingMessagesModalProps = {
  visible: boolean;
  busy: boolean;
  currentTtlSeconds: number | null;
  isCustomActive: boolean;
  customOpen: boolean;
  customValue: string;
  customUnit: number;
  customSeconds: number | null;
  isCustomValid: boolean;
  onClose: () => void;
  onSelectTtl: (ttlSeconds: number | null) => void;
  onToggleCustomOpen: () => void;
  onCustomValueChange: (value: string) => void;
  onCustomUnitChange: (multiplier: number) => void;
};

export function DisappearingMessagesModal({
  visible,
  busy,
  currentTtlSeconds,
  isCustomActive,
  customOpen,
  customValue,
  customUnit,
  customSeconds,
  isCustomValid,
  onClose,
  onSelectTtl,
  onToggleCustomOpen,
  onCustomValueChange,
  onCustomUnitChange,
}: DisappearingMessagesModalProps) {
  const theme = useTheme();

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!busy) onClose();
      }}>
      <View style={styles.profileBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          disabled={busy}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.profileCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.profileTopBar}>
            <Text style={[styles.profileTitle, { color: theme.text }]}>
              Disappearing Messages
            </Text>
            <Pressable disabled={busy} onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>
          <Text style={[styles.fileSub, { color: theme.textSecondary }]}>
            New messages disappear after the selected time once everyone
            has read them. Messages already sent keep their original
            timer.
          </Text>
          <ScrollView style={{ maxHeight: 360 }}>
            {DISAPPEARING_PRESETS.map((preset) => {
              const selected = currentTtlSeconds === preset.ttlSeconds;
              return (
                <Pressable
                  key={preset.label}
                  disabled={busy}
                  onPress={() => void onSelectTtl(preset.ttlSeconds)}
                  style={[styles.memberRow, { borderTopColor: theme.border }]}>
                  <View style={styles.fileInfo}>
                    <Text style={[styles.fileName, { color: theme.text }]}>
                      {preset.label}
                    </Text>
                  </View>
                  <SymbolView
                    name={
                      selected
                        ? {
                            ios: 'checkmark.circle.fill',
                            android: 'check_circle',
                            web: 'check_circle',
                          }
                        : {
                            ios: 'circle',
                            android: 'radio_button_unchecked',
                            web: 'radio_button_unchecked',
                          }
                    }
                    size={20}
                    tintColor={
                      selected
                        ? Brand.colors.primary
                        : theme.textSecondary
                    }
                  />
                </Pressable>
              );
            })}
            <Pressable
              disabled={busy}
              onPress={onToggleCustomOpen}
              style={[styles.memberRow, { borderTopColor: theme.border }]}>
              <View style={styles.fileInfo}>
                <Text style={[styles.fileName, { color: theme.text }]}>
                  Custom
                </Text>
                {isCustomActive ? (
                  <Text
                    style={[styles.fileSub, { color: theme.textSecondary }]}>
                    {formatDisappearingDuration(currentTtlSeconds)}
                  </Text>
                ) : null}
              </View>
              <SymbolView
                name={
                  isCustomActive
                    ? {
                        ios: 'checkmark.circle.fill',
                        android: 'check_circle',
                        web: 'check_circle',
                      }
                    : {
                        ios: 'circle',
                        android: 'radio_button_unchecked',
                        web: 'radio_button_unchecked',
                      }
                }
                size={20}
                tintColor={
                  isCustomActive
                    ? Brand.colors.primary
                    : theme.textSecondary
                }
              />
            </Pressable>
          </ScrollView>
          {customOpen ? (
            <View style={styles.customTtlSection}>
              <View style={styles.customTtlRow}>
                <TextInput
                  value={customValue}
                  onChangeText={onCustomValueChange}
                  keyboardType="decimal-pad"
                  placeholder="Duration"
                  placeholderTextColor={theme.textSecondary}
                  editable={!busy}
                  style={[
                    styles.customTtlInput,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                />
                <View style={styles.customTtlUnits}>
                  {DISAPPEARING_CUSTOM_UNITS.map((unit) => {
                    const unitSelected = customUnit === unit.multiplier;
                    return (
                      <Pressable
                        key={unit.label}
                        disabled={busy}
                        onPress={() => onCustomUnitChange(unit.multiplier)}
                        style={[
                          styles.customTtlUnitChip,
                          {
                            backgroundColor: unitSelected
                              ? Brand.colors.primary
                              : theme.backgroundElement,
                            borderColor: theme.border,
                          },
                        ]}>
                        <Text
                          style={{
                            color: unitSelected
                              ? Brand.colors.primaryForeground
                              : theme.text,
                            fontSize: 12,
                            fontWeight: '700',
                          }}>
                          {unit.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <Text
                style={[
                  styles.fileSub,
                  {
                    color: isCustomValid ? theme.textSecondary : theme.error,
                  },
                ]}>
                {isCustomValid && customSeconds !== null
                  ? `= ${formatDisappearingDuration(customSeconds)}`
                  : 'Enter a duration between 30 seconds and 365 days.'}
              </Text>
              <Pressable
                disabled={!isCustomValid || busy}
                onPress={() => void onSelectTtl(customSeconds)}
                style={[
                  styles.profileActionBtn,
                  {
                    backgroundColor: Brand.colors.primary,
                    alignItems: 'center',
                    opacity: !isCustomValid || busy ? 0.5 : 1,
                  },
                ]}>
                <Text style={styles.profileActionPrimaryText}>
                  {busy ? 'Updating…' : 'Set Custom Duration'}
                </Text>
              </Pressable>
            </View>
          ) : busy ? (
            <ActivityIndicator
              color={Brand.colors.primary}
              style={{ marginTop: 8 }}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  customTtlInput: {
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  customTtlRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  customTtlSection: {
    gap: 10,
  },
  customTtlUnitChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  customTtlUnits: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  fileInfo: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fileName: { fontSize: 13, fontWeight: '600' },
  fileSub: { fontSize: 11 },
  memberRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 8,
  },
  profileActionBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  profileActionPrimaryText: {
    color: Brand.colors.primaryForeground,
    fontSize: 13,
    fontWeight: '700',
  },
  profileBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  profileCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    gap: 12,
    maxHeight: '85%',
    padding: 18,
  },
  profileTitle: { fontSize: 17, fontWeight: '700' },
  profileTopBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
