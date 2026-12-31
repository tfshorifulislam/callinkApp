import { Check, Lock } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { withAlpha } from '@/constants/theme';
import type { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/services/api/client';
import { closePoll, getPollById, voteOnPoll } from '@/services/api/polls.api';
import type { PollData, PollOptionData } from '@/types/chat';

type ThemeColors = ReturnType<typeof useTheme>;

export function formatPollRemainingTime(
  expiresAtIso: string,
  isClosed: boolean,
  isExpired: boolean
): string {
  if (isClosed) return 'Closed';
  const diffMs = new Date(expiresAtIso).getTime() - Date.now();
  if (isExpired || diffMs <= 0) return 'Ended';

  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) {
    return `${Math.max(1, mins)}m left`;
  }
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) {
    return `${hrs}h left`;
  }
  const days = Math.floor(hrs / 24);
  return `${days}d left`;
}

export function formatVoteCount(count: number): string {
  return count === 1 ? '1 vote' : `${count} votes`;
}

type PollOptionRowProps = {
  option: PollOptionData;
  showResults: boolean;
  isSelected: boolean;
  isUserVote: boolean;
  isLeading: boolean;
  disabled: boolean;
  theme: ThemeColors;
  onSelect: (optionId: string) => void;
};

const PollOptionRow = memo(function PollOptionRow({
  option,
  showResults,
  isSelected,
  isUserVote,
  isLeading,
  disabled,
  theme,
  onSelect,
}: PollOptionRowProps) {
  const barAnim = useRef(
    new Animated.Value(showResults ? option.percentage : 0)
  ).current;

  useEffect(() => {
    Animated.timing(barAnim, {
      toValue: showResults ? option.percentage : 0,
      duration: 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [barAnim, option.percentage, showResults]);

  const barWidth = barAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });

  const borderColor = showResults
    ? isUserVote
      ? theme.primary
      : withAlpha(theme.border, 0.9)
    : isSelected
      ? theme.primary
      : withAlpha(theme.border, 0.9);

  const containerBg = !showResults && isSelected
    ? withAlpha(theme.primary, 0.08)
    : theme.backgroundElement;

  const fillColor = isUserVote
    ? withAlpha(theme.primary, 0.2)
    : isLeading
      ? withAlpha(theme.primary, 0.12)
      : withAlpha(theme.textSecondary, 0.12);

  return (
    <Pressable
      accessibilityRole={showResults ? 'text' : 'radio'}
      accessibilityState={
        showResults ? undefined : { selected: isSelected, disabled }
      }
      disabled={disabled || showResults}
      onPress={() => onSelect(option.id)}
      style={({ pressed }) => [
        styles.optionRow,
        {
          borderColor,
          backgroundColor: containerBg,
          opacity: pressed && !showResults && !disabled ? 0.88 : 1,
        },
      ]}>
      {showResults ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.resultBarFill,
            {
              width: barWidth,
              backgroundColor: fillColor,
            },
          ]}
        />
      ) : null}

      <View style={styles.optionContent}>
        <View style={styles.optionLeft}>
          {!showResults ? (
            <View
              style={[
                styles.radioOuter,
                {
                  borderColor: isSelected
                    ? theme.primary
                    : withAlpha(theme.textSecondary, 0.5),
                },
              ]}>
              {isSelected ? (
                <View
                  style={[
                    styles.radioInner,
                    { backgroundColor: theme.primary },
                  ]}
                />
              ) : null}
            </View>
          ) : isUserVote ? (
            <View
              style={[
                styles.votedCheckBadge,
                { backgroundColor: theme.primary },
              ]}>
              <Check size={11} color={theme.primaryForeground} strokeWidth={2.75} />
            </View>
          ) : null}

          <Text
            numberOfLines={2}
            style={[
              styles.optionText,
              {
                color: theme.text,
                fontWeight: isUserVote || (showResults && isLeading) ? '600' : '500',
              },
            ]}>
            {option.text}
          </Text>
        </View>

        {showResults ? (
          <Text
            style={[
              styles.percentageText,
              {
                color: isUserVote ? theme.primary : theme.text,
                fontWeight: isUserVote || isLeading ? '700' : '600',
              },
            ]}>
            {option.percentage}%
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

export type PollCardProps = {
  poll: PollData;
  theme: ThemeColors;
  isMine?: boolean;
  previewMode?: boolean;
  onPollUpdated?: (statusId: string, updatedPoll: PollData) => void;
};

export const PollCard = memo(function PollCard({
  poll,
  theme,
  isMine = false,
  previewMode = false,
  onPollUpdated,
}: PollCardProps) {
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    setSelectedOptionId(null);
    setError(null);
  }, [poll.id]);

  const isExpired = useMemo(
    () =>
      poll.isExpired || new Date(poll.expiresAt).getTime() <= Date.now(),
    [poll.expiresAt, poll.isExpired]
  );

  const isEnded = poll.isClosed || isExpired;
  const showResults = poll.hasVoted || isEnded;

  const maxVotes = useMemo(
    () => Math.max(0, ...poll.options.map((o) => o.voteCount)),
    [poll.options]
  );

  const remainingLabel = useMemo(
    () => formatPollRemainingTime(poll.expiresAt, poll.isClosed, isExpired),
    [poll.expiresAt, poll.isClosed, isExpired]
  );

  const handleSelectOption = useCallback(
    (optionId: string) => {
      if (showResults || submittingRef.current || previewMode) return;
      setError(null);
      setSelectedOptionId(optionId);
    },
    [previewMode, showResults]
  );

  const handleVote = useCallback(async () => {
    if (
      previewMode ||
      !selectedOptionId ||
      showResults ||
      submittingRef.current
    ) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const updated = await voteOnPoll(poll.id, selectedOptionId);
      setSelectedOptionId(null);
      onPollUpdated?.(poll.statusId, updated);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'POLL_ALREADY_VOTED' ||
          err.code === 'POLL_CLOSED' ||
          err.code === 'POLL_EXPIRED')
      ) {
        setError(
          err.code === 'POLL_ALREADY_VOTED'
            ? 'You have already voted on this poll.'
            : err.code === 'POLL_CLOSED'
              ? 'This poll is closed.'
              : 'This poll has expired.'
        );
        void getPollById(poll.id)
          .then((freshPoll) => {
            onPollUpdated?.(poll.statusId, freshPoll);
          })
          .catch(() => {});
      } else {
        setError(
          err instanceof Error ? err.message : 'Could not submit your vote.'
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [onPollUpdated, poll.id, poll.statusId, previewMode, selectedOptionId, showResults]);

  const handleClosePoll = useCallback(async () => {
    if (previewMode || !isMine || isEnded || closing || submittingRef.current) {
      return;
    }
    setClosing(true);
    setError(null);
    try {
      const updated = await closePoll(poll.id);
      onPollUpdated?.(poll.statusId, updated);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not close this poll.'
      );
    } finally {
      setClosing(false);
    }
  }, [closing, isEnded, isMine, onPollUpdated, poll.id, poll.statusId, previewMode]);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.card,
          borderColor: withAlpha(theme.border, 0.85),
        },
      ]}>
      <View style={styles.optionsList}>
        {poll.options.map((option) => (
          <PollOptionRow
            key={option.id}
            option={option}
            showResults={showResults}
            isSelected={selectedOptionId === option.id}
            isUserVote={poll.userVotedOptionId === option.id}
            isLeading={
              showResults && maxVotes > 0 && option.voteCount === maxVotes
            }
            disabled={submitting || closing || previewMode}
            theme={theme}
            onSelect={handleSelectOption}
          />
        ))}
      </View>

      {!showResults && !previewMode ? (
        <Pressable
          accessibilityLabel="Submit poll vote"
          accessibilityRole="button"
          disabled={!selectedOptionId || submitting}
          onPress={() => void handleVote()}
          style={({ pressed }) => [
            styles.voteButton,
            {
              backgroundColor: selectedOptionId
                ? theme.primary
                : withAlpha(theme.primary, 0.35),
              opacity: pressed && selectedOptionId && !submitting ? 0.88 : 1,
            },
          ]}>
          {submitting ? (
            <ActivityIndicator size="small" color={theme.primaryForeground} />
          ) : (
            <Text style={[styles.voteButtonText, { color: theme.primaryForeground }]}>Vote</Text>
          )}
        </Pressable>
      ) : null}

      {error ? (
        <Text style={[styles.errorText, { color: theme.error }]}>{error}</Text>
      ) : null}

      <View style={styles.footerRow}>
        <View style={styles.footerMeta}>
          <Text style={[styles.footerText, { color: theme.textSecondary }]}>
            {formatVoteCount(poll.totalVotes)}
          </Text>
          <Text style={[styles.footerDot, { color: theme.textSecondary }]}>
            ·
          </Text>
          <View style={styles.statusInline}>
            {poll.isClosed ? (
              <Lock
                size={11}
                color={theme.textSecondary}
                strokeWidth={2}
                style={styles.lockIcon}
              />
            ) : null}
            <Text style={[styles.footerText, { color: theme.textSecondary }]}>
              {remainingLabel}
            </Text>
          </View>
        </View>

        {isMine && !isEnded && !previewMode ? (
          <Pressable
            accessibilityLabel="Close poll"
            accessibilityRole="button"
            disabled={closing}
            hitSlop={8}
            onPress={() => void handleClosePoll()}
            style={({ pressed }) => [
              styles.closePollBtn,
              { opacity: pressed || closing ? 0.6 : 1 },
            ]}>
            {closing ? (
              <ActivityIndicator size="small" color={theme.textSecondary} />
            ) : (
              <Text
                style={[styles.closePollText, { color: theme.textSecondary }]}>
                Close poll
              </Text>
            )}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    marginTop: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  optionsList: {
    gap: 8,
  },
  optionRow: {
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderRadius: 11,
    minHeight: 44,
    justifyContent: 'center',
  },
  resultBarFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 10,
  },
  optionContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  optionLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  votedCheckBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  percentageText: {
    fontSize: 13,
    lineHeight: 18,
    minWidth: 36,
    textAlign: 'right',
  },
  voteButton: {
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voteButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  footerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  lockIcon: {
    marginTop: 0.5,
  },
  footerText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  footerDot: {
    fontSize: 12.5,
  },
  closePollBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  closePollText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
