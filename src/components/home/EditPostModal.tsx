import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { MentionSuggestionsList } from '@/components/shared/MentionSuggestionsList';
import { useMentionAutocomplete } from '@/hooks/use-mention-autocomplete';
import { ApiError } from '@/services/api/client';
import { editStatusCaption } from '@/services/api/statuses.api';
import { useAppDispatch } from '@/store/hooks';
import { baseApi } from '@/store/api/baseApi';
import {
  getMemoryPostEditQuota,
  getPostEditQuotaVersion,
  getProfileCacheVersion,
  notifyStatusEdited,
  saveCachedProfile,
  setPostEditQuota,
  subscribePostEditQuota,
} from '@/services/cache/offline-cache';
import type { PostEditQuota, StatusItem } from '@/types/chat';

const MAX_TEXT_POST_LENGTH = 300;
const MAX_MEDIA_CAPTION_LENGTH = 300;

type EditPostModalProps = {
  visible: boolean;
  post: StatusItem | null;
  currentUserId: string;
  onClose: () => void;
  onSaved?: (updated: StatusItem, quota: PostEditQuota) => void;
};

export function EditPostModal(props: EditPostModalProps) {
  if (!props.visible || !props.post) return null;
  return (
    <EditPostModalInner
      key={props.post.id}
      post={props.post}
      currentUserId={props.currentUserId}
      onClose={props.onClose}
      onSaved={props.onSaved}
    />
  );
}

function EditPostModalInner({
  post,
  currentUserId,
  onClose,
  onSaved,
}: {
  post: StatusItem;
  currentUserId: string;
  onClose: () => void;
  onSaved?: (updated: StatusItem, quota: PostEditQuota) => void;
}) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const isTextPost = post.type === 'text';
  const maxChars = isTextPost
    ? MAX_TEXT_POST_LENGTH
    : MAX_MEDIA_CAPTION_LENGTH;

  const [caption, setCaption] = useState(post.textContent ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<PostEditQuota | null>(() =>
    getMemoryPostEditQuota(currentUserId)
  );
  const savingRef = useRef(false);
  const { suggestions: mentionSuggestions, selectMention } =
    useMentionAutocomplete(caption, setCaption, { maxLength: maxChars });

  // Sync live quota updates and refresh silently from backend (`Asia/Dhaka`
  // calendar-day counter) so midnight resets always appear accurately.
  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    const unsubscribe = subscribePostEditQuota(currentUserId, (next) => {
      if (!cancelled) setQuota(next);
    });

    const profileVersionAtStart = getProfileCacheVersion(currentUserId);
    const quotaVersionAtStart = getPostEditQuotaVersion(currentUserId);

    void dispatch(baseApi.endpoints.getMyProfile.initiate())
      .unwrap()
      .then((profile) => {
        if (cancelled) return;
        if (getProfileCacheVersion(currentUserId) === profileVersionAtStart) {
          void saveCachedProfile(currentUserId, profile, {
            authoritative: false,
          });
        }
        if (profile.postEditQuota) {
          setPostEditQuota(currentUserId, profile.postEditQuota, {
            authoritative: false,
            expectedVersion: quotaVersionAtStart,
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentUserId]);

  const limitReached = quota !== null && quota.remaining <= 0;
  const trimmed = caption.trim();
  const saveDisabled =
    saving || limitReached || (isTextPost && trimmed.length === 0);

  const handleSave = async () => {
    if (saveDisabled || savingRef.current) return;
    if (isTextPost && trimmed.length === 0) {
      setError('Status text cannot be empty.');
      return;
    }
    if (trimmed.length > maxChars) {
      setError(`Post cannot exceed ${maxChars} characters.`);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      const payload = trimmed.length > 0 ? trimmed : null;
      const result = await editStatusCaption(post.id, payload);
      setPostEditQuota(currentUserId, result.editQuota);
      await notifyStatusEdited(currentUserId, result.status);
      onSaved?.(result.status, result.editQuota);
      onClose();
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'DAILY_POST_EDIT_LIMIT_REACHED' || err.status === 429)
      ) {
        setPostEditQuota(currentUserId, { limit: 5, used: 5, remaining: 0 });
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not update post. Please try again.'
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const quotaBannerText =
    quota === null
      ? 'Up to 5 post edits per day'
      : quota.remaining <= 0
        ? `Daily edit limit reached (${quota.limit}/${quota.limit})`
        : quota.remaining === 1
          ? '1 edit remaining today'
          : `${quota.remaining} edits remaining today`;

  return (
    <Modal
      visible
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!saving) onClose();
      }}
    >
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            disabled={saving}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close edit post"
          />
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                Edit Post
              </Text>
              <Pressable
                disabled={saving}
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Cancel edit"
              >
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <View
                style={[
                  styles.quotaBanner,
                  limitReached
                    ? styles.quotaBannerLimit
                    : {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                ]}
              >
                <Text
                  style={[
                    styles.quotaText,
                    { color: limitReached ? theme.error : theme.text },
                  ]}
                >
                  {quotaBannerText}
                </Text>
                {limitReached ? (
                  <Text
                    style={[
                      styles.quotaExplain,
                      { color: theme.textSecondary },
                    ]}
                  >
                    You have used all {quota?.limit ?? 5} edits allowed today. Your allowance resets automatically tomorrow. Deleting a post is still available.
                  </Text>
                ) : null}
              </View>

              {!isTextPost ? (
                <Text style={[styles.hintText, { color: theme.textSecondary }]}>
                  Only the caption can be edited. Photo/video media, reactions,
                  and comments remain unchanged.
                </Text>
              ) : null}

              <View
                style={[
                  styles.inputWrap,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    opacity: limitReached ? 0.6 : 1,
                  },
                ]}
              >
                <TextInput
                  multiline
                  maxLength={maxChars}
                  editable={!saving && !limitReached}
                  value={caption}
                  onChangeText={(text) => {
                    setCaption(text.slice(0, maxChars));
                    if (error) setError(null);
                  }}
                  placeholder={
                    isTextPost
                      ? 'Enter post text...'
                      : 'Add a caption (optional)...'
                  }
                  placeholderTextColor={theme.textSecondary}
                  accessibilityLabel={isTextPost ? 'Post text' : 'Post caption'}
                  style={[styles.input, { color: theme.text }]}
                />
              </View>

              <MentionSuggestionsList
                suggestions={mentionSuggestions}
                onSelect={selectMention}
              />

              <View style={styles.metaRow}>
                {!isTextPost && caption.length > 0 && !limitReached && !saving ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove caption"
                    hitSlop={6}
                    onPress={() => setCaption('')}
                  >
                    <Text
                      style={[
                        styles.clearCaptionText,
                        { color: theme.primaryRing },
                      ]}
                    >
                      Remove caption
                    </Text>
                  </Pressable>
                ) : (
                  <View />
                )}
                <Text style={[styles.charCounter, { color: theme.textSecondary }]}>
                  {caption.length} / {maxChars}
                </Text>
              </View>

              {error ? (
                <View style={styles.errorBanner}>
                  <Text style={[styles.errorText, { color: theme.error }]}>
                    {error}
                  </Text>
                </View>
              ) : null}

              <View style={styles.actionsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel"
                  disabled={saving}
                  onPress={onClose}
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                      borderWidth: 1,
                      opacity: saving ? 0.5 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.cancelText, { color: theme.text }]}>
                    Cancel
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save"
                  disabled={saveDisabled}
                  onPress={() => void handleSave()}
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor: theme.primary,
                      opacity: saveDisabled ? 0.5 : 1,
                    },
                  ]}
                >
                  {saving ? (
                    <ActivityIndicator
                      color={theme.primaryForeground}
                      size="small"
                    />
                  ) : (
                    <Text
                      style={[
                        styles.saveText,
                        { color: theme.primaryForeground },
                      ]}
                    >
                      Save
                    </Text>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  modalBackdrop: {
    backgroundColor: Colors.light.backdrop,
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 12,
    maxHeight: '85%',
    padding: 16,
  },
  modalHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 4,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  scrollContent: {
    gap: 10,
    paddingBottom: 16,
  },
  quotaBanner: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  quotaBannerLimit: {
    backgroundColor: Colors.light.dangerSoft,
    borderColor: Colors.light.dangerBorder,
  },
  quotaText: {
    fontSize: 13,
    fontWeight: '700',
  },
  quotaExplain: {
    fontSize: 12,
    lineHeight: 17,
  },
  hintText: {
    fontSize: 12,
    lineHeight: 16,
  },
  inputWrap: {
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 120,
    padding: 12,
  },
  input: {
    fontSize: 15,
    fontWeight: '500',
    minHeight: 96,
    textAlignVertical: 'top',
  },
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  clearCaptionText: {
    fontSize: 12,
    fontWeight: '600',
  },
  charCounter: {
    fontSize: 11,
  },
  errorBanner: {
    backgroundColor: Colors.light.dangerSoft,
    borderColor: Colors.light.dangerBorder,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  actionBtn: {
    alignItems: 'center',
    borderRadius: 10,
    flex: 1,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
  },
  saveText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
