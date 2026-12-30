import { Eye, EyeOff, Plus, Trash2, X } from 'lucide-react-native';
import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PollCard } from '@/components/home/PollCard';
import { withAlpha } from '@/constants/theme';
import type { useTheme } from '@/hooks/use-theme';
import {
  MAX_POLL_OPTIONS,
  MAX_POLL_OPTION_LENGTH,
  MIN_POLL_OPTIONS,
  POLL_DURATION_OPTIONS,
} from '@/services/api/polls.api';
import type { PollData, PollDurationHours } from '@/types/chat';

type ThemeColors = ReturnType<typeof useTheme>;

type PollComposerSectionProps = {
  question: string;
  options: string[];
  durationHours: PollDurationHours;
  showPreview: boolean;
  theme: ThemeColors;
  onChangeOption: (index: number, value: string) => void;
  onAddOption: () => void;
  onRemoveOption: (index: number) => void;
  onChangeDuration: (hours: PollDurationHours) => void;
  onTogglePreview: () => void;
  onExitPollMode: () => void;
};

export const PollComposerSection = memo(function PollComposerSection({
  question,
  options,
  durationHours,
  showPreview,
  theme,
  onChangeOption,
  onAddOption,
  onRemoveOption,
  onChangeDuration,
  onTogglePreview,
  onExitPollMode,
}: PollComposerSectionProps) {
  const previewPoll: PollData = useMemo(() => {
    const now = Date.now();
    return {
      id: 'preview-poll',
      statusId: 'preview-status',
      userId: 'preview-user',
      question: question.trim() || 'Your poll question...',
      options: options.map((opt, idx) => ({
        id: `preview-opt-${idx}`,
        text: opt.trim() || `Option ${idx + 1}`,
        position: idx,
        voteCount: 0,
        percentage: 0,
      })),
      totalVotes: 0,
      expiresAt: new Date(now + durationHours * 3_600_000).toISOString(),
      isClosed: false,
      isExpired: false,
      closedAt: null,
      createdAt: new Date(now).toISOString(),
      hasVoted: false,
      userVotedOptionId: null,
    };
  }, [durationHours, options, question]);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: withAlpha(theme.border, 0.9),
        },
      ]}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Poll Options
        </Text>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityLabel={showPreview ? 'Hide poll preview' : 'Preview poll'}
            accessibilityRole="button"
            hitSlop={6}
            onPress={onTogglePreview}
            style={[
              styles.previewToggle,
              {
                backgroundColor: showPreview
                  ? withAlpha(theme.primary, 0.14)
                  : theme.card,
                borderColor: showPreview
                  ? theme.primary
                  : withAlpha(theme.border, 0.9),
              },
            ]}>
            {showPreview ? (
              <EyeOff size={13} color={theme.primary} />
            ) : (
              <Eye size={13} color={theme.textSecondary} />
            )}
            <Text
              style={[
                styles.previewToggleText,
                { color: showPreview ? theme.primary : theme.textSecondary },
              ]}>
              {showPreview ? 'Edit' : 'Preview'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel="Remove poll"
            accessibilityRole="button"
            hitSlop={6}
            onPress={onExitPollMode}
            style={[
              styles.removePollBtn,
              { backgroundColor: theme.card },
            ]}>
            <X size={14} color={theme.textSecondary} />
          </Pressable>
        </View>
      </View>

      {showPreview ? (
        <View style={styles.previewWrap}>
          <Text
            style={[styles.previewQuestion, { color: theme.text }]}>
            {question.trim() || 'Your poll question...'}
          </Text>
          <PollCard poll={previewPoll} theme={theme} previewMode />
        </View>
      ) : (
        <>
          <View style={styles.optionsList}>
            {options.map((opt, idx) => (
              <View
                key={idx}
                style={[
                  styles.optionInputRow,
                  {
                    backgroundColor: theme.card,
                    borderColor: withAlpha(theme.border, 0.9),
                  },
                ]}>
                <TextInput
                  value={opt}
                  onChangeText={(text) => onChangeOption(idx, text)}
                  placeholder={`Option ${idx + 1}`}
                  placeholderTextColor={theme.textSecondary}
                  maxLength={MAX_POLL_OPTION_LENGTH}
                  style={[styles.optionInput, { color: theme.text }]}
                />
                <Text
                  style={[
                    styles.optionCounter,
                    { color: theme.textSecondary },
                  ]}>
                  {opt.length}/{MAX_POLL_OPTION_LENGTH}
                </Text>
                {options.length > MIN_POLL_OPTIONS ? (
                  <Pressable
                    accessibilityLabel={`Remove option ${idx + 1}`}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => onRemoveOption(idx)}
                    style={styles.removeOptionBtn}>
                    <Trash2 size={15} color={theme.textSecondary} />
                  </Pressable>
                ) : null}
              </View>
            ))}
          </View>

          {options.length < MAX_POLL_OPTIONS ? (
            <Pressable
              accessibilityLabel="Add poll option"
              accessibilityRole="button"
              onPress={onAddOption}
              style={[
                styles.addOptionBtn,
                { borderColor: withAlpha(theme.primary, 0.45) },
              ]}>
              <Plus size={15} color={theme.primary} />
              <Text style={[styles.addOptionText, { color: theme.primary }]}>
                Add option
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.durationBlock}>
            <Text
              style={[styles.durationLabel, { color: theme.textSecondary }]}>
              Poll length
            </Text>
            <View style={styles.durationPills}>
              {POLL_DURATION_OPTIONS.map((item) => {
                const active = item.hours === durationHours;
                return (
                  <Pressable
                    key={item.hours}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => onChangeDuration(item.hours)}
                    style={[
                      styles.durationPill,
                      {
                        backgroundColor: active
                          ? withAlpha(theme.primary, 0.14)
                          : theme.card,
                        borderColor: active
                          ? theme.primary
                          : withAlpha(theme.border, 0.9),
                      },
                    ]}>
                    <Text
                      style={[
                        styles.durationPillText,
                        { color: active ? theme.primary : theme.textSecondary },
                      ]}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginTop: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  previewToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  removePollBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewWrap: {
    gap: 4,
  },
  previewQuestion: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  optionsList: {
    gap: 8,
  },
  optionInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    minHeight: 42,
    gap: 6,
  },
  optionInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 8,
  },
  optionCounter: {
    fontSize: 11,
    fontWeight: '500',
  },
  removeOptionBtn: {
    padding: 4,
  },
  addOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingVertical: 9,
  },
  addOptionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  durationBlock: {
    gap: 6,
    paddingTop: 2,
  },
  durationLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  durationPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  durationPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  durationPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
