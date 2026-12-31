import {
  Atom,
  BookOpen,
  Camera,
  Check,
  Compass,
  Cpu,
  Gamepad2,
  Hash,
  Music,
  Newspaper,
  Palette,
  Plus,
  Sparkles,
  TrendingUp,
  Trophy,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

import { withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/services/api/client';
import {
  createSpace,
  joinSpace,
  listSpaces,
} from '@/services/api/spaces.api';
import {
  MAX_JOINED_OTHER_SPACES,
  MAX_OWNED_SPACES,
  persistSpaceOnboardingCompletion,
  resolveSpaceIconCategory,
  type SpaceIconCategory,
} from '@/services/spaces/space-onboarding';
import type { SpaceItem } from '@/types/chat';

function SpacePillIcon({
  category,
  color,
}: {
  category: SpaceIconCategory;
  color: string;
}) {
  const props = { size: 14, color, strokeWidth: 2 };
  switch (category) {
    case 'tech':
      return <Cpu {...props} />;
    case 'design':
      return <Palette {...props} />;
    case 'music':
      return <Music {...props} />;
    case 'sports':
      return <Trophy {...props} />;
    case 'news':
      return <Newspaper {...props} />;
    case 'gaming':
      return <Gamepad2 {...props} />;
    case 'finance':
      return <TrendingUp {...props} />;
    case 'camera':
      return <Camera {...props} />;
    case 'books':
      return <BookOpen {...props} />;
    case 'travel':
      return <Compass {...props} />;
    case 'science':
      return <Atom {...props} />;
    default:
      return <Hash {...props} />;
  }
}

export const SpaceOnboardingModal = memo(function SpaceOnboardingModal({
  visible,
  userId,
  onCompleted,
}: {
  visible: boolean;
  userId: string;
  onCompleted: () => void;
}) {
  const theme = useTheme();
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const fetchedForUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible || !userId) return;
    if (fetchedForUserRef.current === userId && spaces.length > 0) return;

    let active = true;
    setLoading(true);
    setLoadError(null);
    listSpaces({ page: 1, limit: 16 })
      .then((res) => {
        if (!active) return;
        fetchedForUserRef.current = userId;
        setSpaces(res.items);
        const alreadyJoined = new Set(
          res.items.filter((item) => item.isMember).map((item) => item.id)
        );
        setSelectedIds(alreadyJoined);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : 'Could not load Spaces.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [spaces.length, userId, visible]);

  const ownedCount = useMemo(
    () => spaces.filter((item) => item.creatorId === userId).length,
    [spaces, userId]
  );

  const selectedOtherCount = useMemo(
    () =>
      spaces.filter(
        (item) => selectedIds.has(item.id) && item.creatorId !== userId
      ).length,
    [selectedIds, spaces, userId]
  );

  const toggleSpace = useCallback(
    (space: SpaceItem) => {
      if (submitting || creating) return;
      setActionError(null);

      // Keep already-joined Spaces selected (onboarding only joins new ones).
      if (space.isMember) return;

      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(space.id)) {
          next.delete(space.id);
          return next;
        }
        const currentOtherSelected = spaces.filter(
          (item) => next.has(item.id) && item.creatorId !== userId
        ).length;
        if (
          space.creatorId !== userId &&
          currentOtherSelected >= MAX_JOINED_OTHER_SPACES
        ) {
          setActionError(
            `You can join up to ${MAX_JOINED_OTHER_SPACES} Spaces created by others.`
          );
          return prev;
        }
        next.add(space.id);
        return next;
      });
    },
    [creating, spaces, submitting, userId]
  );

  const handleCreateSpace = useCallback(async () => {
    const trimmed = newSpaceName.trim();
    if (creating || submitting) return;
    if (trimmed.length < 2 || trimmed.length > 60) {
      setActionError('Space name must be 2–60 characters.');
      return;
    }
    if (ownedCount >= MAX_OWNED_SPACES) {
      setActionError(`You can create a maximum of ${MAX_OWNED_SPACES} Spaces.`);
      return;
    }

    setCreating(true);
    setActionError(null);
    try {
      const created = await createSpace({ name: trimmed });
      setSpaces((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setSelectedIds((prev) => new Set(prev).add(created.id));
      setNewSpaceName('');
      setShowCreate(false);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 409 || err.code === 'SPACE_NAME_TAKEN')
      ) {
        setActionError('A Space with that name already exists.');
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Could not create Space.'
        );
      }
    } finally {
      setCreating(false);
    }
  }, [creating, newSpaceName, ownedCount, submitting]);

  const handleSkip = useCallback(() => {
    if (submitting) return;
    void persistSpaceOnboardingCompletion(userId);
    onCompleted();
  }, [onCompleted, submitting, userId]);

  const handleContinue = useCallback(async () => {
    if (submitting || creating) return;
    setSubmitting(true);
    setActionError(null);

    const toJoin = spaces.filter(
      (item) => selectedIds.has(item.id) && !item.isMember
    );

    try {
      if (toJoin.length > 0) {
        const results = await Promise.allSettled(
          toJoin.map((space) => joinSpace(space.id))
        );
        const firstRejected = results.find(
          (r): r is PromiseRejectedResult => r.status === 'rejected'
        );
        if (firstRejected) {
          const joinedMap = new Set<string>();
          results.forEach((r, idx) => {
            if (r.status === 'fulfilled') {
              joinedMap.add(toJoin[idx].id);
            }
          });
          if (joinedMap.size > 0) {
            setSpaces((prev) =>
              prev.map((item) =>
                joinedMap.has(item.id) ? { ...item, isMember: true } : item
              )
            );
          }
          const msg =
            firstRejected.reason instanceof Error
              ? firstRejected.reason.message
              : 'Some Spaces could not be joined.';
          setActionError(msg);
          setSubmitting(false);
          return;
        }
      }

      await persistSpaceOnboardingCompletion(userId);
      onCompleted();
    } finally {
      setSubmitting(false);
    }
  }, [creating, onCompleted, selectedIds, spaces, submitting, userId]);

  const newlySelectedCount = spaces.filter(
    (item) => selectedIds.has(item.id) && !item.isMember
  ).length;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleSkip}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.overlay, { backgroundColor: theme.backdrop }]}
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.topRow}>
            <View
              style={[
                styles.badgePill,
                { backgroundColor: theme.brandSoft },
              ]}
            >
              <Sparkles size={13} color={theme.primary} strokeWidth={2.2} />
              <Text style={[styles.badgeText, { color: theme.primary }]}>
                Welcome to beeSky
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Skip Space selection"
              accessibilityRole="button"
              hitSlop={10}
              onPress={handleSkip}
              disabled={submitting}
              style={({ pressed }) => [
                styles.skipBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.skipText, { color: theme.textSecondary }]}>
                Skip
              </Text>
            </Pressable>
          </View>

          <Text style={[styles.title, { color: theme.text }]}>
            Pick Spaces you like
          </Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            Join communities to personalize your feed, or create your own Space.
            ({selectedOtherCount}/{MAX_JOINED_OTHER_SPACES} joined)
          </Text>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {loading ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="small" color={theme.primary} />
                <Text
                  style={[styles.stateText, { color: theme.textSecondary }]}
                >
                  Loading Spaces...
                </Text>
              </View>
            ) : loadError ? (
              <View style={styles.centerState}>
                <Text style={[styles.stateText, { color: theme.error }]}>
                  {loadError}
                </Text>
              </View>
            ) : spaces.length === 0 ? (
              <View style={styles.centerState}>
                <Text
                  style={[styles.stateText, { color: theme.textSecondary }]}
                >
                  No Spaces yet — create the first one below!
                </Text>
              </View>
            ) : (
              <View style={styles.pillsWrap}>
                {spaces.map((space) => {
                  const selected = selectedIds.has(space.id);
                  const category = resolveSpaceIconCategory(space.name);
                  const iconColor = selected
                    ? theme.primary
                    : theme.textSecondary;

                  return (
                    <Pressable
                      key={space.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => toggleSpace(space)}
                      style={({ pressed }) => [
                        styles.pill,
                        {
                          backgroundColor: selected
                            ? theme.brandSoft
                            : theme.backgroundElement,
                          borderColor: selected
                            ? theme.primary
                            : theme.border,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <SpacePillIcon category={category} color={iconColor} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.pillText,
                          {
                            color: selected ? theme.primary : theme.text,
                          },
                        ]}
                      >
                        {space.name}
                      </Text>
                      {selected ? (
                        <Check
                          size={13}
                          color={theme.primary}
                          strokeWidth={2.5}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            {showCreate ? (
              <View
                style={[
                  styles.createBox,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                ]}
              >
                <TextInput
                  value={newSpaceName}
                  onChangeText={(text) => {
                    setNewSpaceName(text);
                    if (actionError) setActionError(null);
                  }}
                  placeholder="New Space name (e.g. TechTalk)"
                  placeholderTextColor={theme.textSecondary}
                  cursorColor={theme.primary}
                  selectionColor={theme.primary}
                  maxLength={60}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => void handleCreateSpace()}
                  style={[styles.createInput, { color: theme.text }]}
                />
                <Pressable
                  accessibilityLabel="Create Space"
                  accessibilityRole="button"
                  disabled={creating || newSpaceName.trim().length < 2}
                  onPress={() => void handleCreateSpace()}
                  style={({ pressed }) => [
                    styles.createConfirmBtn,
                    {
                      backgroundColor:
                        newSpaceName.trim().length >= 2
                          ? theme.primary
                          : withAlpha(theme.primary, 0.35),
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  {creating ? (
                    <ActivityIndicator
                      size="small"
                      color={theme.primaryForeground}
                    />
                  ) : (
                    <Text
                      style={[
                        styles.createConfirmText,
                        { color: theme.primaryForeground },
                      ]}
                    >
                      Create
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setActionError(null);
                  setShowCreate(true);
                }}
                style={({ pressed }) => [
                  styles.createToggleBtn,
                  { borderColor: theme.border },
                  pressed && styles.pressed,
                ]}
              >
                <Plus size={15} color={theme.primary} strokeWidth={2.2} />
                <Text
                  style={[styles.createToggleText, { color: theme.primary }]}
                >
                  Create your own Space
                </Text>
              </Pressable>
            )}
          </ScrollView>

          {actionError ? (
            <Text style={[styles.errorText, { color: theme.error }]}>
              {actionError}
            </Text>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={submitting || creating}
            onPress={() => void handleContinue()}
            style={({ pressed }) => [
              styles.continueBtn,
              { backgroundColor: theme.primary },
              pressed && styles.pressed,
            ]}
          >
            {submitting ? (
              <ActivityIndicator
                size="small"
                color={theme.primaryForeground}
              />
            ) : (
              <Text
                style={[
                  styles.continueText,
                  { color: theme.primaryForeground },
                ]}
              >
                {newlySelectedCount > 0
                  ? `Join ${newlySelectedCount} & Continue`
                  : 'Continue to Home'}
              </Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    maxHeight: '82%',
    padding: 20,
  },
  topRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  badgePill: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  skipBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  skipText: {
    fontSize: 14,
    fontWeight: '600',
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13.5,
    lineHeight: 19,
    marginBottom: 16,
  },
  scrollArea: {
    maxHeight: 290,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 6,
  },
  centerState: {
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 28,
  },
  stateText: {
    fontSize: 13.5,
    textAlign: 'center',
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pillText: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: '600',
  },
  createToggleBtn: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: 999,
    borderStyle: 'dashed',
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  createToggleText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  createBox: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
  },
  createInput: {
    flex: 1,
    fontSize: 14,
    minHeight: 36,
    paddingVertical: 4,
  },
  createConfirmBtn: {
    alignItems: 'center',
    borderRadius: 10,
    justifyContent: 'center',
    minWidth: 68,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  createConfirmText: {
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 10,
  },
  continueBtn: {
    alignItems: 'center',
    borderRadius: 14,
    height: 46,
    justifyContent: 'center',
    marginTop: 16,
  },
  continueText: {
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.72,
  },
});
