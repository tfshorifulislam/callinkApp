import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { ArrowLeft, Ellipsis, Mic } from "lucide-react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { VoiceCommentPlayer } from "@/components/home/VoiceCommentPlayer";
import {
  VoiceCommentRecorder,
  type RecordedVoiceComment,
} from "@/components/home/VoiceCommentRecorder";
import { Colors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import {
  createPostComment,
  createVoiceComment,
  deletePostComment,
  getPostCommentReplies,
  getPostComments,
  updatePostComment,
  type PostCommentAuthor,
  type PostCommentItem,
} from "@/services/api/comments.api";
import { voiceCommentAudioCoordinator } from "@/services/chat/audio-lifecycle";
import { formatCompactCount } from "@/utils/format-count";
import { isNetworkError } from "@/services/cache/offline-cache";
import { useAppDispatch } from "@/store/hooks";
import { baseApi } from "@/store/api/baseApi";
import { getSocket } from "@/services/socket";
import type { PublicUser } from "@/types/chat";

type PostCommentsModalProps = {
  visible: boolean;
  postId: string | null;
  postAuthorId?: string | null;
  /** Comment to highlight when the modal opens from a notification deep-link. */
  focusCommentId?: string | null;
  initialCommentCount?: number;
  asScreen?: boolean;
  listHeaderComponent?: ReactElement | null;
  onClose: () => void;
  onCommentCountChange?: (postId: string, commentCount: number) => void;
  onAuthorPress?: (author: PostCommentAuthor) => void;
};

const PAGE_LIMIT = 10;
const REPLIES_LIMIT = 10;
const MAX_CONTENT_LENGTH = 300;
const MAX_STORED_DEPTH = 9;
const MAX_VISUAL_THREAD_DEPTH = 3;

type MenuAnchorNode = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

function formatRelativeTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const diffMs = Date.now() - time;
  if (minutes(diffMs) < 1) return "now";
  if (minutes(diffMs) < 60) return `${minutes(diffMs)}m`;
  const hours = Math.floor(diffMs / 3600000);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(time).toLocaleDateString();
}

function minutes(diffMs: number): number {
  return Math.floor(diffMs / 60000);
}

/**
 * User-facing copy for failed comment actions. Raw API errors (backend
 * routes, HTTP statuses, server messages) must never reach the UI, so
 * failures collapse to a generic offline/try-again message.
 */
function userFacingErrorMessage(err: unknown): string {
  return isNetworkError(err)
    ? "You're currently offline. Please try again when you're back online."
    : "Please try again.";
}

export function PostCommentsModal({
  visible,
  postId,
  postAuthorId,
  focusCommentId,
  initialCommentCount,
  asScreen = false,
  listHeaderComponent = null,
  onClose,
  onCommentCountChange,
  onAuthorPress,
}: PostCommentsModalProps) {
  const theme = useTheme();
  const { session } = useAuth();
  const dispatch = useAppDispatch();

  const [items, setItems] = useState<PostCommentItem[]>([]);
  const [repliesByParent, setRepliesByParent] = useState<
    Record<string, PostCommentItem[]>
  >({});
  const [repliesMeta, setRepliesMeta] = useState<
    Record<string, { page: number; totalPages: number; total: number }>
  >({});
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [loadingReplyIds, setLoadingReplyIds] = useState<Set<string>>(
    new Set(),
  );
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [commentCount, setCommentCount] = useState(initialCommentCount ?? 0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // True only when the initial top-level load failed (offline, server
  // unavailable, or any API error). Shows the skeleton instead of any
  // error text; cleared on success and retried on reconnect/reopen.
  const [loadFailed, setLoadFailed] = useState(false);

  const [draft, setDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<PostCommentItem | null>(null);
  const [editTarget, setEditTarget] = useState<PostCommentItem | null>(null);
  const [sending, setSending] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceUploadProgress, setVoiceUploadProgress] = useState<number | null>(
    null,
  );
  const [suggestionState, setSuggestionState] = useState<{
    token: string;
    users: PublicUser[];
  }>({ token: "", users: [] });
  const suggestionSeqRef = useRef(0);
  const listRef = useRef<FlatList<PostCommentItem>>(null);
  const loadSeqRef = useRef(0);

  // Options menu anchored to a comment's three-dot button (owner only).
  const [menuTarget, setMenuTarget] = useState<PostCommentItem | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());

  // Reset per-open state during render when the modal opens for a new
  // post (React-endorsed alternative to resetting in an effect). The
  // fetch itself stays in the effect below, keyed by the same value.
  const openKey =
    visible && postId ? `${postId}:${focusCommentId ?? ""}` : null;
  const [prevOpenKey, setPrevOpenKey] = useState<string | null>(null);
  if (openKey !== prevOpenKey) {
    setPrevOpenKey(openKey);
    if (openKey) {
      setItems([]);
      setRepliesByParent({});
      setRepliesMeta({});
      setExpandedIds(new Set());
      setLoadingReplyIds(new Set());
      setPage(1);
      setTotalPages(1);
      setDraft("");
      setReplyTarget(null);
      setEditTarget(null);
      setSuggestionState({ token: "", users: [] });
      setCommentCount(initialCommentCount ?? 0);
      setLoading(true);
      setLoadingMore(false);
      setLoadFailed(false);
    }
  }

  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const MENU_WIDTH = 170;
  const MENU_ITEM_HEIGHT = 36;
  const MENU_GAP = 6;
  const MENU_MARGIN = 10;

  const closeMenu = useCallback(() => {
    setMenuTarget(null);
    setMenuAnchor(null);
  }, []);

  const openMenu = useCallback((comment: PostCommentItem) => {
    const node = menuButtonRefs.current.get(comment.id);
    if (node) {
      node.measureInWindow((x, y, width, height) => {
        setMenuAnchor({ x, y, width, height });
        setMenuTarget(comment);
      });
    } else {
      setMenuAnchor(null);
      setMenuTarget(comment);
    }
  }, []);

  const registerMenuButton = useCallback(
    (id: string, node: MenuAnchorNode | null) => {
      if (node) {
        menuButtonRefs.current.set(id, node);
      } else {
        menuButtonRefs.current.delete(id);
      }
    },
    [],
  );

  // Position the menu below the tapped button, flipping above when there
  // isn't enough room, and keeping it within the screen bounds.
  const menuHeight = 2 * MENU_ITEM_HEIGHT;
  const anchor = menuAnchor ?? { x: 0, y: 0, width: 0, height: 0 };
  const belowMenuTop = anchor.y + anchor.height + MENU_GAP;
  const rawMenuTop =
    belowMenuTop + menuHeight <= windowHeight - MENU_MARGIN
      ? belowMenuTop
      : Math.max(0, anchor.y - menuHeight - MENU_GAP);
  const menuTop = Math.min(
    Math.max(rawMenuTop, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowHeight - menuHeight - MENU_MARGIN),
  );
  const menuLeft = Math.min(
    Math.max(anchor.x, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowWidth - MENU_WIDTH - MENU_MARGIN),
  );

  const applyServerCount = useCallback(
    (count: number) => {
      setCommentCount(count);
      if (postId) onCommentCountChange?.(postId, count);
    },
    [postId, onCommentCountChange],
  );

  // Pure fetch (no setState): the open effect awaits this and applies
  // results in async continuations only.
  const fetchTopLevelPage = useCallback(
    (targetPage: number) => {
      if (!postId) return Promise.reject(new Error("Missing post"));
      return getPostComments(postId, targetPage, PAGE_LIMIT);
    },
    [postId],
  );

  const loadTopLevel = useCallback(
    async (targetPage: number, append: boolean) => {
      if (!postId) return;
      const seq = ++loadSeqRef.current;
      try {
        const res = await fetchTopLevelPage(targetPage);
        if (seq !== loadSeqRef.current) return;
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...res.items.filter((c) => !seen.has(c.id))];
        });
        setPage(targetPage);
        setTotalPages(res.pagination.totalPages);
        applyServerCount(res.commentCount);
        setLoadFailed(false);
      } catch {
        // Never surface raw API/network errors. An initial-load failure
        // shows the skeleton (retried on reconnect/reopen); append
        // failures just stop the footer spinner and keep loaded items.
        if (seq === loadSeqRef.current && !append) {
          setLoadFailed(true);
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [postId, fetchTopLevelPage, applyServerCount],
  );

  useEffect(() => {
    if (!openKey) return;
    const seq = ++loadSeqRef.current;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchTopLevelPage(1);
        if (cancelled || seq !== loadSeqRef.current) return;
        setItems(res.items);
        setPage(1);
        setTotalPages(res.pagination.totalPages);
        applyServerCount(res.commentCount);
        setLoadFailed(false);
      } catch {
        // Skeleton state instead of any raw error text (offline, server
        // unavailable, missing route, timeout — all treated the same).
        if (!cancelled && seq === loadSeqRef.current) {
          setLoadFailed(true);
        }
      } finally {
        if (!cancelled && seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openKey, fetchTopLevelPage, applyServerCount]);

  // Retry the initial load once per connectivity-return signal while
  // the skeleton is showing. Signals: socket (re)connect and the app
  // returning to the foreground. Reopening the modal also retries via
  // the open effect above. No timer/polling loop: each failed attempt
  // re-arms and waits for the next signal.
  const retryLoad = useCallback(() => {
    if (!postId) return;
    setLoadFailed(false);
    setLoading(true);
    void loadTopLevel(1, false);
  }, [postId, loadTopLevel]);

  useEffect(() => {
    if (!visible || !loadFailed) return;
    const socket = getSocket();
    const handleConnect = () => retryLoad();
    socket?.on("connect", handleConnect);
    const appStateSub = AppState.addEventListener("change", (next) => {
      if (next === "active") retryLoad();
    });
    return () => {
      socket?.off("connect", handleConnect);
      appStateSub.remove();
    };
  }, [visible, loadFailed, retryLoad]);

  // Keep the latest comments in view when the keyboard opens: the
  // composer sits directly above the keyboard, so scroll the list to
  // its end (newest comments) as the keyboard arrives.
  const itemsLengthRef = useRef(0);
  itemsLengthRef.current = items.length;

  const scrollToLatest = useCallback(() => {
    if (itemsLengthRef.current === 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated: true });
    });
  }, []);

  useEffect(() => {
    if (!visible) return;
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;

    const showSub = Keyboard.addListener(showEvent, (e) => {
      const nextHeight = e.endCoordinates?.height ?? 0;
      setKeyboardHeight(nextHeight);
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(scrollToLatest, 60);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      showSub.remove();
      hideSub.remove();
    };
  }, [visible, scrollToLatest]);

  // Deep-link focus: when the highlighted comment is among the loaded
  // top-level items, scroll it into view (best-effort).
  useEffect(() => {
    if (!visible || !focusCommentId || items.length === 0) return;
    const index = items.findIndex((c) => c.id === focusCommentId);
    if (index < 0) return;
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({
          index,
          viewPosition: 0.25,
          animated: false,
        });
      } catch {
        // Index not measured yet; highlight styling still applies.
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [visible, focusCommentId, items]);

  const fetchReplies = useCallback(
    async (parentId: string, targetPage: number) => {
      if (!postId) return;
      setLoadingReplyIds((prev) => new Set(prev).add(parentId));
      try {
        const res = await getPostCommentReplies(
          postId,
          parentId,
          targetPage,
          REPLIES_LIMIT,
        );
        setRepliesByParent((prev) => {
          if (targetPage === 1) return { ...prev, [parentId]: res.items };
          const existing = prev[parentId] ?? [];
          const seen = new Set(existing.map((c) => c.id));
          return {
            ...prev,
            [parentId]: [
              ...existing,
              ...res.items.filter((c) => !seen.has(c.id)),
            ],
          };
        });
        setRepliesMeta((prev) => ({
          ...prev,
          [parentId]: {
            page: targetPage,
            totalPages: res.pagination.totalPages,
            total: res.pagination.total,
          },
        }));
      } catch (err) {
        Alert.alert("Could not load replies", userFacingErrorMessage(err));
      } finally {
        setLoadingReplyIds((prev) => {
          const next = new Set(prev);
          next.delete(parentId);
          return next;
        });
      }
    },
    [postId],
  );

  const toggleReplies = useCallback(
    (comment: PostCommentItem) => {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(comment.id)) {
          next.delete(comment.id);
        } else {
          next.add(comment.id);
          if (!repliesByParent[comment.id]) {
            void fetchReplies(comment.id, 1);
          }
        }
        return next;
      });
    },
    [fetchReplies, repliesByParent],
  );

  const replaceCommentInTree = useCallback(
    (
      commentId: string,
      updater: (c: PostCommentItem) => PostCommentItem | null,
    ) => {
      setItems((prev) =>
        prev
          .map((c) => (c.id === commentId ? updater(c) : c))
          .filter((c): c is PostCommentItem => c !== null),
      );
      setRepliesByParent((prev) => {
        const next: Record<string, PostCommentItem[]> = {};
        for (const [parentId, replies] of Object.entries(prev)) {
          next[parentId] = replies
            .map((c) => (c.id === commentId ? updater(c) : c))
            .filter((c): c is PostCommentItem => c !== null);
        }
        return next;
      });
    },
    [],
  );

  const handleSend = useCallback(async () => {
    if (!postId || sending) return;
    const content = draft.trim();
    if (!content) return;
    setSending(true);
    try {
      if (editTarget) {
        const res = await updatePostComment(postId, editTarget.id, content);
        replaceCommentInTree(res.comment.id, () => res.comment);
        applyServerCount(res.commentCount);
        setEditTarget(null);
      } else if (replyTarget) {
        const parent = replyTarget;
        const res = await createPostComment(postId, content, parent.id);
        setRepliesByParent((prev) => ({
          ...prev,
          [parent.id]: [...(prev[parent.id] ?? []), res.comment],
        }));
        setExpandedIds((prev) => new Set(prev).add(parent.id));
        replaceCommentInTree(parent.id, (c) => ({
          ...c,
          replyCount: c.replyCount + 1,
        }));
        applyServerCount(res.commentCount);
        setReplyTarget(null);
      } else {
        const res = await createPostComment(postId, content);
        setItems((prev) =>
          prev.some((c) => c.id === res.comment.id)
            ? prev
            : [...prev, res.comment],
        );
        applyServerCount(res.commentCount);
      }
      setDraft("");
      setSuggestionState({ token: "", users: [] });
    } catch (err) {
      Alert.alert(
        editTarget ? "Could not save comment" : "Could not post comment",
        userFacingErrorMessage(err),
      );
    } finally {
      setSending(false);
    }
  }, [
    postId,
    sending,
    draft,
    editTarget,
    replyTarget,
    replaceCommentInTree,
    applyServerCount,
  ]);

  const handleSendVoice = useCallback(
    async (recording: RecordedVoiceComment) => {
      if (!postId || sending) return;
      setSending(true);
      setVoiceUploadProgress(0);
      try {
        const parent = replyTarget;
        const res = await createVoiceComment(
          postId,
          {
            uri: recording.uri,
            fileName: recording.fileName,
            mimeType: recording.mimeType,
            byteSize: recording.byteSize,
            durationSeconds: recording.durationSeconds,
            waveform: recording.waveform,
            parentCommentId: parent?.id,
          },
          (percent) => setVoiceUploadProgress(percent),
        );

        if (parent) {
          setRepliesByParent((prev) => ({
            ...prev,
            [parent.id]: [...(prev[parent.id] ?? []), res.comment],
          }));
          setExpandedIds((prev) => new Set(prev).add(parent.id));
          replaceCommentInTree(parent.id, (c) => ({
            ...c,
            replyCount: c.replyCount + 1,
          }));
          setReplyTarget(null);
        } else {
          setItems((prev) =>
            prev.some((c) => c.id === res.comment.id)
              ? prev
              : [...prev, res.comment],
          );
        }
        applyServerCount(res.commentCount);
        setIsRecordingVoice(false);
      } catch (err) {
        Alert.alert("Could not post voice comment", userFacingErrorMessage(err));
      } finally {
        setSending(false);
        setVoiceUploadProgress(null);
      }
    },
    [applyServerCount, postId, replaceCommentInTree, replyTarget, sending],
  );

  const handleDelete = useCallback(
    (comment: PostCommentItem) => {
      if (!postId) return;
      Alert.alert("Delete comment", "This comment will be removed.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                const res = await deletePostComment(postId, comment.id);
                applyServerCount(res.commentCount);
                replaceCommentInTree(comment.id, () => null);
                if (comment.parentCommentId) {
                  const parentId = comment.parentCommentId;
                  replaceCommentInTree(parentId, (c) => ({
                    ...c,
                    replyCount: Math.max(0, c.replyCount - 1),
                  }));
                }
                if (editTarget?.id === comment.id) setEditTarget(null);
                if (replyTarget?.id === comment.id) setReplyTarget(null);
              } catch (err) {
                Alert.alert(
                  "Could not delete comment",
                  userFacingErrorMessage(err),
                );
              }
            })();
          },
        },
      ]);
    },
    [postId, applyServerCount, replaceCommentInTree, editTarget, replyTarget],
  );

  // Mention autocomplete: debounce user search for a trailing @token.
  // Suggestions are stored with the token they were fetched for and
  // only rendered while that token still matches the draft, so the
  // empty case needs no synchronous setState in the effect.
  const currentMentionToken =
    /(?:^|\s)@((?:beesky\.)?[A-Za-z0-9_]*)$/i.exec(draft)?.[1] ?? "";
  const suggestions =
    currentMentionToken && suggestionState.token === currentMentionToken
      ? suggestionState.users
      : [];
  useEffect(() => {
    const token =
      /(?:^|\s)@((?:beesky\.)?[A-Za-z0-9_]*)$/i.exec(draft)?.[1] ?? "";
    if (!token) return;
    const seq = ++suggestionSeqRef.current;
    const timer = setTimeout(() => {
      void dispatch(
        baseApi.endpoints.searchUsers.initiate({ query: token, limit: 6 }),
      ).unwrap()
        .then((users) => {
          if (seq !== suggestionSeqRef.current) return;
          const lower = token.toLowerCase();
          setSuggestionState({
            token,
            users: users.filter(
              (u) =>
                u.username.toLowerCase().startsWith(lower) ||
                u.username.toLowerCase().includes(lower),
            ),
          });
        })
        .catch(() => {
          if (seq === suggestionSeqRef.current) {
            setSuggestionState({ token, users: [] });
          }
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [draft, dispatch]);

  useEffect(() => {
    return () => {
      voiceCommentAudioCoordinator.pauseAll();
    };
  }, []);

  const pickSuggestion = useCallback((user: PublicUser) => {
    setDraft((prev) =>
      prev.replace(/@((?:beesky\.)?[A-Za-z0-9_]*)$/i, `@${user.username} `),
    );
    setSuggestionState({ token: "", users: [] });
    suggestionSeqRef.current++;
  }, []);

  const handleClose = useCallback(() => {
    voiceCommentAudioCoordinator.pauseAll();
    setDraft("");
    setReplyTarget(null);
    setEditTarget(null);
    setIsRecordingVoice(false);
    setVoiceUploadProgress(null);
    setSuggestionState({ token: "", users: [] });
    onClose();
  }, [onClose]);

  const openAuthor = useCallback(
    (author: PostCommentAuthor | null) => {
      if (!author?.id || !onAuthorPress) return;
      onAuthorPress(author);
    },
    [onAuthorPress],
  );

  const renderRichContent = useCallback(
    (comment: PostCommentItem) => {
      if (comment.isDeleted) {
        return (
          <Text style={[styles.deletedText, { color: theme.textSecondary }]}>
            This comment was deleted.
          </Text>
        );
      }
      if (comment.type === "audio") {
        return (
          <VoiceCommentPlayer
            commentId={comment.id}
            audioUrl={comment.audioUrl}
            durationSeconds={comment.audioDurationSeconds}
            waveform={comment.audioWaveform}
          />
        );
      }
      const byUsername = new Map(
        comment.mentionedUsers.map((m) => [m.username.toLowerCase(), m]),
      );
      const parts = comment.content.split(/(@(?:beesky\.)?[A-Za-z0-9_]{2,50})/gi);
      return (
        <Text style={[styles.content, { color: theme.text }]}>
          {parts.map((part, index) => {
            if (!part.startsWith("@")) return <Text key={index}>{part}</Text>;
            const mentioned = byUsername.get(part.slice(1).toLowerCase());
            return (
              <Text
                key={index}
                style={{ color: theme.primary, fontWeight: "600" }}
                onPress={
                  mentioned
                    ? () =>
                        openAuthor({
                          id: mentioned.id,
                          name: mentioned.username,
                          username: mentioned.username,
                          avatarUrl: null,
                        })
                    : undefined
                }
              >
                {part}
              </Text>
            );
          })}
        </Text>
      );
    },
    [theme.text, theme.textSecondary, theme.primary, openAuthor],
  );

  // Function declaration (hoisted) so the recursive reply rendering
  // below can reference it without a TDZ/lint violation.
  function renderComment(comment: PostCommentItem) {
    const isFocused = focusCommentId === comment.id;
    const replies = repliesByParent[comment.id] ?? [];
    const meta = repliesMeta[comment.id];
    const expanded = expandedIds.has(comment.id);
    const loadingReplies = loadingReplyIds.has(comment.id);
    const avatarSize = comment.depth === 0 ? 34 : 28;
    const showParentSpine =
      comment.replyCount > 0 || (expanded && replies.length > 0);
    const canIndentChildren = comment.depth < MAX_VISUAL_THREAD_DEPTH;
    const threadOffset = Math.round(avatarSize / 2) - 1;
    const hasMoreReplies = Boolean(meta && meta.page < meta.totalPages);

    return (
      <View
        key={comment.id}
        style={[
          styles.commentBlock,
          comment.depth === 0
            ? styles.topLevelCommentBlock
            : styles.replyCommentBlock,
        ]}
      >
        <View
          style={[
            styles.commentRow,
            isFocused
              ? { backgroundColor: theme.backgroundSelected, borderRadius: 10 }
              : null,
          ]}
        >
          <View style={[styles.avatarCol, { width: avatarSize }]}>
            <Pressable
              accessibilityLabel={
                comment.author
                  ? `View ${comment.author.name}'s profile`
                  : undefined
              }
              hitSlop={4}
              onPress={() => openAuthor(comment.author)}
            >
              <AvatarBadge
                uri={comment.author?.avatarUrl}
                name={comment.author?.name ?? "?"}
                size={avatarSize}
              />
            </Pressable>
            {showParentSpine ? (
              <View
                style={[
                  styles.avatarThreadLine,
                  { backgroundColor: theme.border },
                ]}
              />
            ) : null}
          </View>
          <View style={styles.commentMeta}>
            <View
              style={[
                styles.authorNameRow,
                { justifyContent: "space-between" },
              ]}
            >
              <Pressable
                hitSlop={2}
                onPress={() => openAuthor(comment.author)}
                style={{
                  alignItems: "center",
                  flexDirection: "row",
                  flexShrink: 1,
                  flexWrap: "nowrap",
                }}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.authorName,
                    { color: theme.text, flexShrink: 1 },
                  ]}
                >
                  {comment.author?.name ?? "Unknown"}
                </Text>
                {comment.author?.isVerified ? (
                  <VerifiedSeal size={14} style={{ marginLeft: 4 }} />
                ) : null}
                {comment.author?.username ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.authorName,
                      {
                        color: theme.textSecondary,
                        fontWeight: "400",
                        marginLeft: 4,
                        flexShrink: 1,
                      },
                    ]}
                  >
                    @{comment.author.username}
                  </Text>
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.authorName,
                    {
                      color: theme.textSecondary,
                      fontWeight: "400",
                      marginLeft: 4,
                      flexShrink: 1,
                    },
                  ]}
                >
                  {"\u00B7"} {formatRelativeTime(comment.createdAt)}
                </Text>
              </Pressable>
              {comment.isMine ? (
                <Pressable
                  accessibilityLabel="Open comment options"
                  hitSlop={6}
                  style={styles.menuButton}
                  onPress={() => openMenu(comment)}
                  ref={(node) => registerMenuButton(comment.id, node)}
                >
                  <Ellipsis nonScalingStroke color={theme.text} />
                </Pressable>
              ) : null}
            </View>
            {renderRichContent(comment)}
            {!comment.isDeleted ? (
              <View style={styles.actionRow}>
                {comment.depth < MAX_STORED_DEPTH ? (
                  <Pressable
                    accessibilityLabel="Reply to comment"
                    hitSlop={6}
                    onPress={() => {
                      setEditTarget(null);
                      setReplyTarget(comment);
                    }}
                  >
                    <Text
                      style={[
                        styles.actionText,
                        { color: theme.textSecondary },
                      ]}
                    >
                      Reply
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>

        {comment.replyCount > 0 && !expanded ? (
          <Pressable
            accessibilityLabel={`View ${comment.replyCount} replies`}
            hitSlop={6}
            style={[
              styles.repliesToggle,
              { marginLeft: avatarSize + 10 },
            ]}
            onPress={() => toggleReplies(comment)}
          >
            <Text
              style={[
                styles.repliesToggleText,
                { color: theme.primary },
              ]}
            >
              View {comment.replyCount}{" "}
              {comment.replyCount === 1 ? "reply" : "replies"}
            </Text>
          </Pressable>
        ) : null}

        {expanded ? (
          <View
            style={[
              styles.threadChildrenWrap,
              canIndentChildren
                ? {
                    marginLeft: threadOffset,
                    borderLeftColor: theme.border,
                    borderLeftWidth: 1.5,
                    paddingLeft: 12,
                  }
                : null,
            ]}
          >
            {loadingReplies && replies.length === 0 ? (
              <ActivityIndicator
                size="small"
                color={theme.primary}
                style={styles.repliesLoading}
              />
            ) : (
              replies.map((reply) => renderComment(reply))
            )}
            {hasMoreReplies && meta ? (
              <Pressable
                hitSlop={6}
                style={styles.repliesToggle}
                onPress={() => void fetchReplies(comment.id, meta.page + 1)}
              >
                <Text
                  style={[
                    styles.repliesToggleText,
                    { color: theme.primary },
                  ]}
                >
                  Load more replies
                </Text>
              </Pressable>
            ) : null}
            {comment.replyCount > 0 ? (
              <Pressable
                hitSlop={6}
                style={styles.repliesToggle}
                onPress={() => toggleReplies(comment)}
              >
                <Text
                  style={[
                    styles.repliesToggleText,
                    { color: theme.textSecondary },
                  ]}
                >
                  Hide replies
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  // Comment-section skeleton: mirrors a comment row (avatar + text
  // bars) so the loading and offline/server-unavailable states look
  // identical. Scoped to the list area only — header, composer, and
  // the underlying feed are unaffected.
  const renderCommentsSkeleton = () => (
    <View style={styles.skeletonList} accessibilityElementsHidden>
      {Array.from({ length: 4 }).map((_, index) => (
        <View key={index} style={styles.skeletonRow}>
          <View
            style={[
              styles.skeletonAvatar,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
          <View style={styles.skeletonMeta}>
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: "55%" },
              ]}
            />
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: "85%" },
              ]}
            />
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: "40%" },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );

  const canSend =
    draft.trim().length > 0 &&
    draft.trim().length <= MAX_CONTENT_LENGTH &&
    !sending;

  const listEmptyNode =
    items.length === 0 && (loading || loadFailed) ? (
      renderCommentsSkeleton()
    ) : items.length === 0 ? (
      <View style={styles.centerState}>
        <Text style={[styles.stateText, { color: theme.textSecondary }]}>
          No comments yet. Be the first to comment.
        </Text>
      </View>
    ) : null;

  const bodyContent = (
    <>
      {asScreen ? (
        <View
          style={[
            styles.screenHeader,
            { borderBottomColor: theme.border },
          ]}
        >
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={handleClose}
            style={styles.screenBackBtn}
          >
            <ArrowLeft size={22} color={theme.text} />
          </Pressable>
          <Text style={[styles.title, { color: theme.text }]}>
            beeSky
            {commentCount > 0 ? ` (${formatCompactCount(commentCount)})` : ""}
          </Text>
          <View style={styles.screenBackBtn} />
        </View>
      ) : (
        <View style={styles.header}>
          <Text style={[styles.title, { color: theme.text }]}>
            Comments
            {commentCount > 0 ? ` (${formatCompactCount(commentCount)})` : ""}
          </Text>
          <Pressable
            accessibilityLabel="Close comments"
            hitSlop={10}
            onPress={handleClose}
          >
            <SymbolView
              name={{ ios: "xmark", android: "close", web: "close" }}
              size={22}
              tintColor={theme.text}
            />
          </Pressable>
        </View>
      )}

      {!asScreen && !listHeaderComponent && items.length === 0 ? (
        listEmptyNode
      ) : (
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => renderComment(item)}
          ListHeaderComponent={listHeaderComponent ?? undefined}
          ListEmptyComponent={listEmptyNode ?? undefined}
          showsVerticalScrollIndicator={false}
          style={styles.list}
          initialNumToRender={10}
          windowSize={7}
          maxToRenderPerBatch={8}
          removeClippedSubviews={Platform.OS === "android"}
          contentContainerStyle={[
            styles.listContent,
            asScreen && styles.screenListContent,
          ]}
          keyboardShouldPersistTaps="handled"
          onEndReached={() => {
            if (!loadingMore && page < totalPages) {
              setLoadingMore(true);
              void loadTopLevel(page + 1, true);
            }
          }}
          onEndReachedThreshold={0.4}
          onScrollToIndexFailed={() => {}}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator
                color={theme.primary}
                style={styles.footerSpinner}
              />
            ) : undefined
          }
        />
      )}

            {suggestions.length > 0 ? (
              <View style={[styles.suggestions, { borderColor: theme.border }]}>
                {suggestions.map((user) => (
                  <Pressable
                    key={user.id}
                    style={styles.suggestionRow}
                    onPress={() => pickSuggestion(user)}
                  >
                    <AvatarBadge
                      uri={user.avatarUrl}
                      name={user.name}
                      size={28}
                    />
                    <Text
                      style={[styles.suggestionName, { color: theme.text }]}
                    >
                      @{user.username}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.suggestionSub,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {user.name}
                    </Text>
                    {user.isVerified ? <VerifiedSeal size={14} /> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}

            {replyTarget || editTarget ? (
              <View style={styles.targetChip}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.targetChipText,
                    { color: theme.textSecondary },
                  ]}
                >
                  {editTarget
                    ? "Editing comment"
                    : `Replying to @${replyTarget?.author?.username ?? ""}`}
                </Text>
                <Pressable
                  accessibilityLabel="Cancel"
                  hitSlop={6}
                  onPress={() => {
                    setReplyTarget(null);
                    if (editTarget) {
                      setEditTarget(null);
                      setDraft("");
                    }
                  }}
                >
                  <SymbolView
                    name={{
                      ios: "xmark.circle.fill",
                      android: "cancel",
                      web: "cancel",
                    }}
                    size={18}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
              </View>
            ) : null}

            {isRecordingVoice && !editTarget ? (
              <VoiceCommentRecorder
                onCancel={() => setIsRecordingVoice(false)}
                onSend={handleSendVoice}
                uploadProgress={voiceUploadProgress}
                sending={sending}
              />
            ) : (
              <>
                <View style={styles.composer}>
                  <AvatarBadge
                    uri={session?.user.avatarUrl ?? null}
                    name={session?.user.name ?? ""}
                    size={34}
                  />
                  <TextInput
                    value={draft}
                    onChangeText={(text) => {
                      if (text.length <= MAX_CONTENT_LENGTH) setDraft(text);
                    }}
                    placeholder={
                      replyTarget ? "Write a reply…" : "Add a comment…"
                    }
                    placeholderTextColor={theme.textSecondary}
                    onFocus={scrollToLatest}
                    multiline
                    maxLength={MAX_CONTENT_LENGTH}
                    style={[
                      styles.input,
                      {
                        color: theme.text,
                        borderColor: theme.border,
                        backgroundColor: theme.backgroundElement,
                      },
                    ]}
                  />
                  {!editTarget && !draft.trim() ? (
                    <Pressable
                      accessibilityLabel={
                        replyTarget
                          ? "Record voice reply"
                          : "Record voice comment"
                      }
                      accessibilityRole="button"
                      disabled={sending}
                      onPress={() => {
                        Keyboard.dismiss();
                        setIsRecordingVoice(true);
                      }}
                      style={[
                        styles.sendBtn,
                        {
                          backgroundColor: theme.backgroundElement,
                          borderColor: theme.border,
                          borderWidth: StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      <Mic size={18} color={theme.text} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityLabel={
                      editTarget ? "Save comment" : "Post comment"
                    }
                    accessibilityRole="button"
                    disabled={!canSend}
                    onPress={() => void handleSend()}
                    style={[
                      styles.sendBtn,
                      {
                        backgroundColor: theme.primary,
                        opacity: canSend ? 1 : 0.45,
                      },
                    ]}
                  >
                    {sending ? (
                      <ActivityIndicator
                        size="small"
                        color={theme.primaryForeground}
                      />
                    ) : (
                      <SymbolView
                        name={{
                          ios: "paperplane.fill",
                          android: "send",
                          web: "send",
                        }}
                        size={18}
                        tintColor={theme.primaryForeground}
                      />
                    )}
                  </Pressable>
                </View>
                <Text
                  style={[styles.charCount, { color: theme.textSecondary }]}
                >
                  {draft.length}/{MAX_CONTENT_LENGTH}
                </Text>
              </>
            )}
    </>
  );

  const optionsMenuModal = (
    <Modal
      visible={Boolean(menuTarget)}
      animationType="fade"
      transparent
      onRequestClose={closeMenu}
    >
        <View style={styles.menuBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
          <View
            style={[
              styles.menuCard,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                left: menuLeft,
                top: menuTop,
                width: MENU_WIDTH,
              },
            ]}
          >
            {menuTarget ? (
              <>
                {menuTarget.type !== "audio" ? (
                  <Pressable
                    accessibilityLabel="Edit comment"
                    hitSlop={6}
                    onPress={() => {
                      closeMenu();
                      setIsRecordingVoice(false);
                      setReplyTarget(null);
                      setEditTarget(menuTarget);
                      setDraft(menuTarget.content);
                    }}
                    style={styles.menuItem}
                  >
                    <Text style={[styles.menuItemText, { color: theme.text }]}>
                      Edit
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityLabel="Delete comment"
                  hitSlop={6}
                  onPress={() => {
                    closeMenu();
                    handleDelete(menuTarget);
                  }}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemDanger, { color: theme.error }]}>
                    Delete
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
  );

  if (asScreen) {
    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.screenRoot, { backgroundColor: theme.background }]}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={styles.screenBody}>
            {bodyContent}
          </View>
        </KeyboardAvoidingView>
        {optionsMenuModal}
      </SafeAreaView>
    );
  }

  const effectiveKeyboardHeight = visible ? keyboardHeight : 0;
  const sheetMaxHeight = Math.max(
    240,
    Math.min(
      windowHeight * 0.88,
      windowHeight - effectiveKeyboardHeight - insets.top - 12,
    ),
  );
  const sheetPaddingBottom =
    effectiveKeyboardHeight > 0 ? 10 : Math.max(12, insets.bottom);

  const modalSheetContent = (
    <View
      style={[
        styles.backdrop,
        Platform.OS === "android" && effectiveKeyboardHeight > 0
          ? { paddingBottom: effectiveKeyboardHeight }
          : null,
      ]}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityLabel="Close comments"
        onPress={handleClose}
      />
      <View
        style={[
          styles.sheet,
          listHeaderComponent ? styles.sheetWithHeader : null,
          {
            backgroundColor: theme.card,
            borderColor: theme.border,
            maxHeight: sheetMaxHeight,
            paddingBottom: sheetPaddingBottom,
          },
        ]}
      >
        {bodyContent}
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      {Platform.OS === "ios" ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {modalSheetContent}
        </KeyboardAvoidingView>
      ) : (
        <View style={{ flex: 1 }}>{modalSheetContent}</View>
      )}
      {optionsMenuModal}
    </Modal>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
  },
  screenBody: {
    flex: 1,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  screenHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  screenBackBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  screenListContent: {
    paddingTop: 4,
  },
  backdrop: {
    backgroundColor: Colors.light.backdrop,
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: "88%",
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  sheetWithHeader: {
    minHeight: "62%",
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  title: { fontSize: 18, fontWeight: "700" },
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { paddingVertical: 6 },
  centerState: { alignItems: "center", gap: 10, padding: 28 },
  stateText: { fontSize: 14, textAlign: "center" },
  skeletonList: { gap: 14, paddingHorizontal: 4, paddingVertical: 6 },
  skeletonRow: { flexDirection: "row", gap: 10, padding: 4 },
  skeletonAvatar: { borderRadius: 17, height: 34, width: 34 },
  skeletonMeta: { flex: 1, gap: 6 },
  skeletonBar: { borderRadius: 6, height: 12 },
  footerSpinner: { padding: 14 },
  commentBlock: { marginBottom: 4 },
  topLevelCommentBlock: { marginBottom: 12 },
  replyCommentBlock: { marginTop: 8, marginBottom: 2 },
  commentRow: { flexDirection: "row", gap: 10, paddingVertical: 2 },
  avatarCol: { alignItems: "center" },
  avatarThreadLine: {
    borderRadius: 1,
    flex: 1,
    marginTop: 4,
    minHeight: 8,
    width: 1.5,
  },
  threadChildrenWrap: {
    marginTop: 2,
  },
  commentMeta: { flex: 1, minWidth: 0 },
  authorNameRow: { alignItems: "center", flexDirection: "row", gap: 5 },
  authorName: { flexShrink: 1, fontSize: 13, fontWeight: "600" },
  content: { fontSize: 14, marginTop: 2 },
  deletedText: { fontSize: 14, fontStyle: "italic", marginTop: 2 },
  actionRow: { flexDirection: "row", gap: 16, marginTop: 6 },
  actionText: { fontSize: 12, fontWeight: "600" },
  menuButton: { padding: 4 },
  menuBackdrop: {
    flex: 1,
    backgroundColor: Colors.light.backdropLight,
    justifyContent: "flex-end",
  },
  menuCard: {
    position: "absolute",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 4,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  menuItemText: { fontSize: 14, fontWeight: "600" },
  menuItemDanger: { fontSize: 14, fontWeight: "600" },
  repliesToggle: { marginTop: 6, paddingVertical: 2 },
  repliesToggleText: { fontSize: 12, fontWeight: "700" },
  repliesLoading: { marginTop: 6, alignSelf: "flex-start" },
  suggestions: {
    borderTopWidth: 1,
    paddingVertical: 4,
  },
  suggestionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  suggestionName: { fontSize: 13, fontWeight: "700" },
  suggestionSub: { flex: 1, fontSize: 12 },
  targetChip: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingVertical: 6,
  },
  targetChipText: { flex: 1, fontSize: 12 },
  composer: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingTop: 8,
  },
  input: {
    borderRadius: 20,
    borderWidth: 1,
    flex: 1,
    fontSize: 14,
    maxHeight: 110,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sendBtn: {
    alignItems: "center",
    borderRadius: 20,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  charCount: { fontSize: 11, marginTop: 4, textAlign: "right" },
});

