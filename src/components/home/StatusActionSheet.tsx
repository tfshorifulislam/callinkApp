import {
  EyeOff,
  Flag,
  Pencil,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Colors } from "@/constants/theme";
import type { PostFriendshipStatus } from "@/hooks/use-post-friendships";
import { useTheme } from "@/hooks/use-theme";
import { deleteStatus } from "@/services/api/statuses.api";
import type { FeedFeedbackType } from "@/services/api/feed.api";
import { recordPostDeleted } from "@/services/cache/profile-post-count";
import { applyDeletedPostToProfileCache } from "@/services/cache/profile-posts-cache";
import { store } from "@/store";
import { baseApi } from "@/store/api/baseApi";
import { blockUser, reportUser } from "@/services/api/users.api";
import type { StatusItem } from "@/types/chat";

const REPORT_REASONS = [
  "Spam",
  "Harassment",
  "Impersonation",
  "Inappropriate content",
  "Scam or fraud",
  "Other",
] as const;

export interface StatusActionSheetProps {
  target: StatusItem | null;
  currentUserId: string;
  friendshipStatus?: PostFriendshipStatus;
  friendshipActing: boolean;
  onClose: () => void;
  onEditPost: (item: StatusItem) => void;
  onHidePost: (item: StatusItem) => void;
  onFeedFeedback?: (item: StatusItem, feedbackType: FeedFeedbackType) => void;
  onPostDeleted: (statusId: string) => void;
  onUserBlocked: (userId: string) => void;
  onUnmutual: (
    authorId: string,
    authorName: string | null | undefined,
  ) => void;
  onMutualAction: (authorId: string) => void;
}

/**
 * Threads-style bottom action sheet for post options (Edit/Hide/Delete for
 * own posts; Mutual/Unmutual, Hide Post, Report, and Hide User for others).
 */
export function StatusActionSheet({
  target,
  currentUserId,
  friendshipStatus,
  friendshipActing,
  onClose,
  onEditPost,
  onHidePost,
  onFeedFeedback,
  onPostDeleted,
  onUserBlocked,
  onUnmutual,
  onMutualAction,
}: StatusActionSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [sheetTranslateY] = useState(() => new Animated.Value(320));

  useEffect(() => {
    if (!target) return;
    sheetTranslateY.setValue(320);
    Animated.spring(sheetTranslateY, {
      toValue: 0,
      useNativeDriver: true,
      damping: 26,
      stiffness: 280,
      mass: 0.9,
    }).start();
  }, [target, sheetTranslateY]);

  const confirmDelete = useCallback(
    (item: StatusItem) => {
      onClose();
      Alert.alert("Delete post?", "This post will be removed for everyone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await deleteStatus(item.id);
                recordPostDeleted(item.userId, item.id);
                applyDeletedPostToProfileCache(item.userId, item.id);
                store.dispatch(
                  baseApi.util.invalidateTags([
                    { type: "StatusFeed", id: "LIST" },
                    { type: "Status", id: "MY_STATUSES" },
                    { type: "StatusItem", id: item.id },
                  ]),
                );
                onPostDeleted(item.id);
              } catch (err) {
                Alert.alert(
                  "Could not delete",
                  err instanceof Error ? err.message : "Please try again.",
                );
              }
            })();
          },
        },
      ]);
    },
    [onClose, onPostDeleted],
  );

  const handleReportPost = useCallback(
    (item: StatusItem) => {
      onClose();
      Alert.alert("Report", "Choose a reason", [
        ...REPORT_REASONS.map((reason) => ({
          text: reason,
          onPress: () => {
            void reportUser(item.userId, {
              reason,
              details: `Reported from Status post (status ${item.id})`,
            })
              .then(() => {
                Alert.alert(
                  "Report submitted",
                  "Thank you. Our team will review your report.",
                );
              })
              .catch((err) => {
                Alert.alert(
                  "Report failed",
                  err instanceof Error
                    ? err.message
                    : "Could not submit report.",
                );
              });
          },
        })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    },
    [onClose],
  );

  const confirmHideUser = useCallback(
    (item: StatusItem) => {
      onClose();
      Alert.alert(
        "Block user?",
        "You won't be able to see each other's posts or message and call this user.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Block User",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await blockUser(item.userId);
                  onUserBlocked(item.userId);
                  Alert.alert(
                    "User blocked",
                    "This user has been blocked.",
                  );
                } catch (err) {
                  Alert.alert(
                    "Could not block user",
                    err instanceof Error ? err.message : "Please try again.",
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [onClose, onUserBlocked],
  );

  const isOwn =
    target !== null &&
    Boolean(currentUserId) &&
    target.userId === currentUserId;

  return (
    <Modal
      visible={Boolean(target)}
      animationType="fade"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.menuBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
        />
        <Animated.View
          style={[
            styles.bottomSheet,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
              paddingBottom: Math.max(insets.bottom, 18),
              transform: [{ translateY: sheetTranslateY }],
            },
          ]}
        >
          <View style={styles.sheetHandleWrap}>
            <View
              style={[styles.sheetHandle, { backgroundColor: theme.border }]}
            />
          </View>
          {target ? (
            <View style={styles.sheetGroups}>
              {isOwn ? (
                <>
                  <View
                    style={[
                      styles.sheetGroup,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    {target.type !== "poll" ? (
                      <>
                        <Pressable
                          onPress={() => {
                            onClose();
                            onEditPost(target);
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Edit Post
                          </Text>
                          <Pencil size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                      </>
                    ) : null}
                    {onFeedFeedback ? (
                      <>
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "show_more");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Show More Like This
                          </Text>
                          <ThumbsUp size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "show_less");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Show Less Like This
                          </Text>
                          <ThumbsDown size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "not_interested");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Not Interested
                          </Text>
                          <EyeOff size={18} color={theme.text} />
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        onPress={() => {
                          onClose();
                          onHidePost(target);
                        }}
                        style={({ pressed }) => [
                          styles.menuItem,
                          pressed && styles.menuItemPressed,
                        ]}
                      >
                        <Text style={[styles.menuItemText, { color: theme.text }]}>
                          Hide Post
                        </Text>
                        <EyeOff size={18} color={theme.text} />
                      </Pressable>
                    )}
                  </View>
                  <View
                    style={[
                      styles.sheetGroup,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    <Pressable
                      onPress={() => confirmDelete(target)}
                      style={({ pressed }) => [
                        styles.menuItem,
                        pressed && styles.menuItemPressed,
                      ]}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Delete Post
                      </Text>
                      <Trash2 size={18} color={theme.error} />
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <View
                    style={[
                      styles.sheetGroup,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    {friendshipStatus === "following" ? (
                      <>
                        <Pressable
                          disabled={friendshipActing}
                          onPress={() => {
                            onClose();
                            onUnmutual(target.userId, target.author?.name);
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.menuItemText,
                              {
                                color: theme.text,
                                opacity: friendshipActing ? 0.5 : 1,
                              },
                            ]}
                          >
                            Unfollow
                          </Text>
                          <UserMinus size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                      </>
                    ) : null}

                    {friendshipStatus !== undefined &&
                    friendshipStatus !== "following" ? (
                      <>
                        <Pressable
                          disabled={friendshipActing}
                          onPress={() => {
                            onClose();
                            onMutualAction(target.userId);
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.menuItemText,
                              {
                                color: theme.text,
                                opacity: friendshipActing ? 0.5 : 1,
                              },
                            ]}
                          >
                            {friendshipStatus === "follow_back"
                              ? "Follow Back"
                              : "Follow"}
                          </Text>
                          <UserPlus size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                      </>
                    ) : null}

                    {onFeedFeedback ? (
                      <>
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "show_more");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Show More Like This
                          </Text>
                          <ThumbsUp size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "show_less");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Show Less Like This
                          </Text>
                          <ThumbsDown size={18} color={theme.text} />
                        </Pressable>
                        <View
                          style={[
                            styles.sheetSeparator,
                            { backgroundColor: theme.border },
                          ]}
                        />
                        <Pressable
                          onPress={() => {
                            onClose();
                            onFeedFeedback(target, "not_interested");
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            pressed && styles.menuItemPressed,
                          ]}
                        >
                          <Text style={[styles.menuItemText, { color: theme.text }]}>
                            Not Interested
                          </Text>
                          <EyeOff size={18} color={theme.text} />
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        onPress={() => {
                          onClose();
                          onHidePost(target);
                        }}
                        style={({ pressed }) => [
                          styles.menuItem,
                          pressed && styles.menuItemPressed,
                        ]}
                      >
                        <Text style={[styles.menuItemText, { color: theme.text }]}>
                          Hide Post
                        </Text>
                        <EyeOff size={18} color={theme.text} />
                      </Pressable>
                    )}
                  </View>

                  <View
                    style={[
                      styles.sheetGroup,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    <Pressable
                      onPress={() => handleReportPost(target)}
                      style={({ pressed }) => [
                        styles.menuItem,
                        pressed && styles.menuItemPressed,
                      ]}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Report
                      </Text>
                      <Flag size={18} color={theme.error} />
                    </Pressable>
                    <View
                      style={[
                        styles.sheetSeparator,
                        { backgroundColor: theme.border },
                      ]}
                    />
                    <Pressable
                      onPress={() => confirmHideUser(target)}
                      style={({ pressed }) => [
                        styles.menuItem,
                        pressed && styles.menuItemPressed,
                      ]}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Block User
                      </Text>
                      <EyeOff size={18} color={theme.error} />
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          ) : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  menuBackdrop: {
    backgroundColor: Colors.light.backdropLight,
    flex: 1,
    justifyContent: "flex-end",
  },
  bottomSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
    width: "100%",
  },
  sheetHandleWrap: {
    alignItems: "center",
    paddingBottom: 14,
  },
  sheetHandle: {
    borderRadius: 999,
    height: 4,
    width: 36,
  },
  sheetGroups: {
    gap: 12,
  },
  sheetGroup: {
    borderRadius: 14,
    overflow: "hidden",
  },
  sheetSeparator: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },
  menuItem: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  menuItemPressed: {
    opacity: 0.65,
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: "600",
  },
  menuItemDanger: {
    fontSize: 15,
    fontWeight: "600",
  },
});
