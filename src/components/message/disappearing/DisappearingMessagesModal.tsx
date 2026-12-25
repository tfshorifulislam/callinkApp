import {
  Check,
  ChevronDown,
  ChevronUp,
  Timer,
  X,
} from 'lucide-react-native';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';
import { Colors } from '@/constants/theme';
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
  const insets = useSafeAreaInsets();
  const isTimerActive = currentTtlSeconds !== null && currentTtlSeconds > 0;
  const currentSummary = formatDisappearingDuration(currentTtlSeconds);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!busy) onClose();
      }}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            disabled={busy}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                paddingBottom: Math.max(18, insets.bottom + 12),
              },
            ]}>
            <View style={styles.handleWrap}>
              <View style={[styles.handle, { backgroundColor: theme.border }]} />
            </View>

            <View style={styles.topBar}>
              <View style={styles.headerTitleGroup}>
                <View
                  style={[
                    styles.headerIconBadge,
                    {
                      backgroundColor: isTimerActive
                        ? theme.brandSoft
                        : theme.backgroundElement,
                    },
                  ]}>
                  <Timer
                    size={19}
                    color={
                      isTimerActive
                        ? Brand.colors.primaryRing
                        : theme.textSecondary
                    }
                    strokeWidth={2.2}
                  />
                </View>
                <View style={styles.headerTextCol}>
                  <Text style={[styles.title, { color: theme.text }]}>
                    Disappearing Messages
                  </Text>
                  <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                    Message auto-expiry timer
                  </Text>
                </View>
              </View>
              <Pressable
                disabled={busy}
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: theme.backgroundElement },
                  pressed && !busy ? { opacity: 0.72 } : null,
                ]}>
                <X size={18} color={theme.textSecondary} strokeWidth={2.2} />
              </Pressable>
            </View>

            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: isTimerActive
                    ? theme.brandSoft
                    : theme.backgroundElement,
                  borderColor: isTimerActive
                    ? Brand.colors.primaryRing
                    : theme.border,
                },
              ]}>
              <View style={styles.statusHeaderRow}>
                <Text
                  style={[styles.statusLabel, { color: theme.textSecondary }]}>
                  Current setting
                </Text>
                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor: isTimerActive
                        ? Brand.colors.primary
                        : theme.card,
                      borderColor: isTimerActive
                        ? Brand.colors.primaryRing
                        : theme.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.statusPillText,
                      {
                        color: isTimerActive
                          ? theme.primaryForeground
                          : theme.textSecondary,
                      },
                    ]}>
                    {currentSummary}
                  </Text>
                </View>
              </View>
              <Text style={[styles.helperText, { color: theme.textSecondary }]}>
                New messages disappear after the selected time once everyone has
                read them. Already sent messages keep their original timer.
              </Text>
            </View>

            <ScrollView
              style={styles.scrollArea}
              contentContainerStyle={styles.optionsList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {DISAPPEARING_PRESETS.map((preset) => {
                const selected = currentTtlSeconds === preset.ttlSeconds;
                return (
                  <Pressable
                    key={preset.label}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={preset.label}
                    accessibilityState={{ selected, disabled: busy }}
                    onPress={() => void onSelectTtl(preset.ttlSeconds)}
                    style={({ pressed }) => [
                      styles.optionCard,
                      {
                        backgroundColor: selected
                          ? theme.brandSoft
                          : theme.backgroundElement,
                        borderColor: selected
                          ? Brand.colors.primaryRing
                          : theme.border,
                        borderWidth: selected ? 1.5 : 1,
                        opacity: busy && !selected ? 0.6 : pressed ? 0.8 : 1,
                      },
                    ]}>
                    <View style={styles.optionLeft}>
                      <Text
                        style={[
                          styles.optionLabel,
                          {
                            color: theme.text,
                            fontWeight: selected ? '700' : '600',
                          },
                        ]}>
                        {preset.label}
                      </Text>
                      {selected ? (
                        <Text
                          style={[
                            styles.activeTagText,
                            { color: Brand.colors.primaryRing },
                          ]}>
                          Current
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.radioCircle,
                        {
                          backgroundColor: selected
                            ? Brand.colors.primary
                            : 'transparent',
                          borderColor: selected
                            ? Brand.colors.primaryRing
                            : theme.textSecondary,
                        },
                      ]}>
                      {selected ? (
                        <Check
                          size={13}
                          color={theme.primaryForeground}
                          strokeWidth={2.8}
                        />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}

              <Pressable
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Custom duration"
                accessibilityState={{ expanded: customOpen, disabled: busy }}
                onPress={onToggleCustomOpen}
                style={({ pressed }) => [
                  styles.optionCard,
                  {
                    backgroundColor: isCustomActive
                      ? theme.brandSoft
                      : theme.backgroundElement,
                    borderColor:
                      isCustomActive || customOpen
                        ? Brand.colors.primaryRing
                        : theme.border,
                    borderWidth: isCustomActive || customOpen ? 1.5 : 1,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}>
                <View style={styles.optionTextCol}>
                  <Text
                    style={[
                      styles.optionLabel,
                      {
                        color: theme.text,
                        fontWeight: isCustomActive ? '700' : '600',
                      },
                    ]}>
                    Custom Duration
                  </Text>
                  <Text
                    style={[styles.customSub, { color: theme.textSecondary }]}>
                    {isCustomActive
                      ? `Active: ${formatDisappearingDuration(currentTtlSeconds)}`
                      : 'Set any duration from 30 seconds to 365 days'}
                  </Text>
                </View>
                <View style={styles.customRightRow}>
                  {isCustomActive ? (
                    <View
                      style={[
                        styles.radioCircle,
                        {
                          backgroundColor: Brand.colors.primary,
                          borderColor: Brand.colors.primaryRing,
                        },
                      ]}>
                      <Check
                        size={13}
                        color={theme.primaryForeground}
                        strokeWidth={2.8}
                      />
                    </View>
                  ) : null}
                  {customOpen ? (
                    <ChevronUp size={18} color={theme.textSecondary} />
                  ) : (
                    <ChevronDown size={18} color={theme.textSecondary} />
                  )}
                </View>
              </Pressable>

              {customOpen ? (
                <View
                  style={[
                    styles.customPanel,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                    },
                  ]}>
                  <Text
                    style={[styles.customFieldLabel, { color: theme.textSecondary }]}>
                    Enter duration
                  </Text>
                  <TextInput
                    value={customValue}
                    onChangeText={onCustomValueChange}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 15"
                    placeholderTextColor={theme.textSecondary}
                    editable={!busy}
                    style={[
                      styles.customInput,
                      {
                        backgroundColor: theme.card,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                  />
                  <View style={styles.unitsGrid}>
                    {DISAPPEARING_CUSTOM_UNITS.map((unit) => {
                      const unitSelected = customUnit === unit.multiplier;
                      return (
                        <Pressable
                          key={unit.label}
                          disabled={busy}
                          onPress={() => onCustomUnitChange(unit.multiplier)}
                          style={({ pressed }) => [
                            styles.unitChip,
                            {
                              backgroundColor: unitSelected
                                ? Brand.colors.primary
                                : theme.card,
                              borderColor: unitSelected
                                ? Brand.colors.primaryRing
                                : theme.border,
                              opacity: pressed ? 0.8 : 1,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.unitChipText,
                              {
                                color: unitSelected
                                  ? theme.primaryForeground
                                  : theme.text,
                              },
                            ]}>
                            {unit.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text
                    style={[
                      styles.validationText,
                      {
                        color: isCustomValid ? Brand.colors.primaryRing : theme.error,
                      },
                    ]}>
                    {isCustomValid && customSeconds !== null
                      ? `Messages will expire ${formatDisappearingDuration(customSeconds)} after read`
                      : 'Enter a duration between 30 seconds and 365 days.'}
                  </Text>
                  <View style={styles.customActionsRow}>
                    <Pressable
                      disabled={busy}
                      onPress={onClose}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        {
                          backgroundColor: theme.card,
                          borderColor: theme.border,
                          opacity: busy ? 0.5 : pressed ? 0.8 : 1,
                        },
                      ]}>
                      <Text style={[styles.secondaryBtnText, { color: theme.text }]}>
                        Cancel
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={!isCustomValid || busy}
                      onPress={() => void onSelectTtl(customSeconds)}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        {
                          backgroundColor: Brand.colors.primary,
                          opacity: !isCustomValid || busy ? 0.5 : pressed ? 0.85 : 1,
                        },
                      ]}>
                      {busy ? (
                        <ActivityIndicator
                          size="small"
                          color={theme.primaryForeground}
                        />
                      ) : null}
                      <Text
                        style={[
                          styles.primaryBtnText,
                          { color: theme.primaryForeground },
                        ]}>
                        {busy ? 'Saving…' : 'Set Custom Duration'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </ScrollView>

            {busy && !customOpen ? (
              <View style={styles.savingRow}>
                <ActivityIndicator size="small" color={Brand.colors.primary} />
                <Text style={[styles.savingText, { color: theme.textSecondary }]}>
                  Updating timer…
                </Text>
              </View>
            ) : !customOpen ? (
              <Pressable
                disabled={busy}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.cancelFooterBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}>
                <Text style={[styles.secondaryBtnText, { color: theme.text }]}>
                  Cancel
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  activeTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  backdrop: {
    backgroundColor: Colors.light.backdrop,
    flex: 1,
    justifyContent: 'flex-end',
  },
  cancelFooterBtn: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 12,
    maxHeight: '88%',
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  customActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  customFieldLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  customInput: {
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 15,
    fontWeight: '600',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  customPanel: {
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
  customRightRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  customSub: {
    fontSize: 11,
  },
  flex: {
    flex: 1,
  },
  handle: {
    borderRadius: 2,
    height: 4,
    width: 38,
  },
  handleWrap: {
    alignItems: 'center',
    paddingBottom: 2,
  },
  headerIconBadge: {
    alignItems: 'center',
    borderRadius: 12,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  headerTextCol: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  headerTitleGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    minWidth: 0,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 17,
  },
  optionCard: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  optionLabel: {
    fontSize: 14,
  },
  optionLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 8,
  },
  optionTextCol: {
    flex: 1,
    gap: 2,
    minWidth: 0,
    paddingRight: 8,
  },
  optionsList: {
    gap: 7,
    paddingBottom: 4,
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 10,
    flex: 1.5,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 12,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  radioCircle: {
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1.6,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  savingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 8,
  },
  savingText: {
    fontSize: 12,
    fontWeight: '600',
  },
  scrollArea: {
    maxHeight: 380,
  },
  secondaryBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  statusCard: {
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  statusHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  unitChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  unitChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  unitsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  validationText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
