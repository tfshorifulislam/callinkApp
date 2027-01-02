import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/providers/auth-provider";
import { baseApi } from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type { PublicUser } from "@/types/chat";

const TRAILING_MENTION_RE = /(?:^|\s)@((?:beesky\.)?[A-Za-z0-9_]*)$/i;

export function extractMentionQuery(text: string): string | null {
  const match = TRAILING_MENTION_RE.exec(text);
  return match ? match[1] : null;
}

export function insertMentionIntoText(
  text: string,
  username: string,
  maxLength?: number,
): string {
  const updated = text.replace(/@((?:beesky\.)?[A-Za-z0-9_]*)$/i, `@${username} `);
  return typeof maxLength === "number" ? updated.slice(0, maxLength) : updated;
}

/**
 * Debounced @mention user suggestion hook for post captions and edits.
 * Typing `@` triggers suggestions immediately (showing contacts / recent
 * users from `/users/search?q=`), and typing characters narrows by both
 * username and display name.
 */
export function useMentionAutocomplete(
  text: string,
  onChangeText: (next: string) => void,
  options?: { maxLength?: number; enabled?: boolean },
) {
  const dispatch = useAppDispatch();
  const { session } = useAuth();
  const currentUserId = session?.user.id ?? "";
  const enabled = options?.enabled ?? true;
  const maxLength = options?.maxLength;

  const activeToken = enabled ? extractMentionQuery(text) : null;
  const [suggestionState, setSuggestionState] = useState<{
    token: string | null;
    users: PublicUser[];
  }>({ token: null, users: [] });
  const seqRef = useRef(0);

  useEffect(() => {
    if (activeToken === null) return;
    const seq = ++seqRef.current;
    const delay = activeToken.length === 0 ? 100 : 220;
    const timer = setTimeout(() => {
      void dispatch(
        baseApi.endpoints.searchUsers.initiate({ query: activeToken, limit: 6 }),
      )
        .unwrap()
        .then((users) => {
          if (seq !== seqRef.current) return;
          const lower = activeToken.toLowerCase();
          const filtered = (Array.isArray(users) ? users : []).filter((u) => {
            if (!u?.id || u.isBlocked || u.id === currentUserId) return false;
            if (!lower) return true;
            return (
              u.username.toLowerCase().includes(lower) ||
              u.name.toLowerCase().includes(lower)
            );
          });
          setSuggestionState({ token: activeToken, users: filtered });
        })
        .catch(() => {
          if (seq === seqRef.current) {
            setSuggestionState({ token: activeToken, users: [] });
          }
        });
    }, delay);

    return () => clearTimeout(timer);
  }, [activeToken, currentUserId, dispatch]);

  const suggestions =
    activeToken !== null && suggestionState.token === activeToken
      ? suggestionState.users
      : [];

  const selectMention = useCallback(
    (user: PublicUser) => {
      onChangeText(insertMentionIntoText(text, user.username, maxLength));
      setSuggestionState({ token: null, users: [] });
      seqRef.current++;
    },
    [maxLength, onChangeText, text],
  );

  const clearSuggestions = useCallback(() => {
    setSuggestionState({ token: null, users: [] });
    seqRef.current++;
  }, []);

  return {
    suggestions,
    selectMention,
    clearSuggestions,
  };
}
