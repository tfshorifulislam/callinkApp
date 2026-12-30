import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';

import { registerApiTokenGetter } from '@/services/api/client';
import { clearAllMemoryCaches } from '@/services/cache/offline-cache';
import { clearProfilePostCounts } from '@/services/cache/profile-post-count';
import { clearProfilePostsCache } from '@/services/cache/profile-posts-cache';
import { clearVideoMetaCache } from '@/services/media/video-meta';
import { clearDecryptedAttachmentCache } from '@/services/chat/attachment-files';
import { stopAllCallTones } from '@/services/calls/call-ringtone';
import {
  fetchSessionUser,
  logoutFromServer,
  signInWithGoogle as requestGoogleSignIn,
  signOutFromGoogle,
} from '@/services/auth/google-auth';
import { clearStoredSession, loadStoredSession, saveStoredSession } from '@/services/auth/session';
import {
  registerDevicePushToken,
  unregisterDevicePushToken,
} from '@/services/notifications/push-notifications';
import { connectMobileSocket, disconnectMobileSocket } from '@/services/socket';
import { useAppDispatch } from '@/store/hooks';
import { clearAuth, setSession as setReduxSession, setAuthUser } from '@/store/slices/authSlice';
import { clearUser } from '@/store/slices/userSlice';
import { baseApi } from '@/store/api/baseApi';
import type { AuthSession, AuthStatus, AuthUser } from '@/types/auth';
import { AuthError } from '@/types/auth';

type AuthContextValue = {
  status: AuthStatus;
  session: AuthSession | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isSigningIn: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  updateSessionUser: (partial: Partial<AuthUser>) => void;
  signOut: () => Promise<void>;
  clearError: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function getAuthErrorMessage(caught: unknown): string {
  if (caught instanceof AuthError) {
    return caught.message;
  }

  return 'We couldn’t complete sign-in. Please try again.';
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dispatch = useAppDispatch();

  const signingInRef = useRef(false);
  const accessTokenRef = useRef<string | null>(null);

  const applySession = useCallback((nextSession: AuthSession | null) => {
    accessTokenRef.current = nextSession?.accessToken ?? null;
    registerApiTokenGetter(() => accessTokenRef.current);
    setSession(nextSession);
  }, []);

  useEffect(() => {
    registerApiTokenGetter(() => accessTokenRef.current);
  }, []);

  // Sync auth session to Redux store so RTK Query and other consumers
  // can read authenticated user state without touching SecureStore.
  useEffect(() => {
    if (session) {
      dispatch(setReduxSession(session));
    } else {
      dispatch(clearAuth());
      dispatch(clearUser());
    }
  }, [dispatch, session]);

  // Sync profile updates to Redux user slice.
  useEffect(() => {
    if (session?.user) {
      dispatch(setAuthUser(session.user));
    }
  }, [dispatch, session?.user]);

  useEffect(() => {
    let isMounted = true;

    async function restoreSession() {
      try {
        const storedSession = await loadStoredSession();

        if (!isMounted) {
          return;
        }

        if (!storedSession) {
          applySession(null);
          setStatus('unauthenticated');
          return;
        }

        applySession(storedSession);
        setStatus('authenticated');
        void connectMobileSocket();

        // Verify stored token against callink-server in background
        try {
          const user = await fetchSessionUser(storedSession.accessToken);
          if (!isMounted) return;
          const refreshedSession: AuthSession = {
            ...storedSession,
            user,
          };
          await saveStoredSession(refreshedSession);
          if (isMounted) {
            applySession(refreshedSession);
          }
        } catch (verifyErr) {
          if (!isMounted) return;
          if (verifyErr instanceof AuthError && verifyErr.code === 'invalid_session') {
            await clearStoredSession();
            if (isMounted) {
              applySession(null);
              setStatus('unauthenticated');
            }
          }
        }
      } catch {
        if (!isMounted) {
          return;
        }

        applySession(null);
        setStatus('unauthenticated');
      }
    }

    void restoreSession();

    return () => {
      isMounted = false;
    };
  }, [applySession]);

  const persistAndActivateSession = useCallback(async (nextSession: AuthSession) => {
    await saveStoredSession(nextSession);
    console.info('[CallinkAuth] Session persisted to SecureStore', {
      userId: nextSession.user.id,
    });
    // Drop any cached data from a previous account before activating the
    // new authenticated user's backend profile.
    clearProfilePostCounts();
    clearProfilePostsCache();
    clearVideoMetaCache();
    clearDecryptedAttachmentCache();
    dispatch(clearUser());
    dispatch(baseApi.util.resetApiState());
    applySession(nextSession);
    setStatus('authenticated');
    void connectMobileSocket();
  }, [applySession, dispatch]);

  const signInWithGoogle = useCallback(async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setError(null);
    setIsSigningIn(true);

    try {
      const nextSession = await requestGoogleSignIn();
      await persistAndActivateSession(nextSession);
    } catch (caught) {
      if (caught instanceof AuthError && caught.code === 'cancelled') {
        setError(null);
      } else {
        setError(getAuthErrorMessage(caught));
      }
    } finally {
      signingInRef.current = false;
      setIsSigningIn(false);
    }
  }, [persistAndActivateSession]);

  useEffect(() => {
    if (status === 'authenticated') {
      void registerDevicePushToken();
    }
  }, [status]);

  const signOut = useCallback(async () => {
    setError(null);
    const currentToken = session?.accessToken;

    try {
      // Stop any ringing/ringback tone immediately on logout (the
      // call provider also stops tones on unmount; this covers the
      // case where in-app audio outlives the provider tree).
      void stopAllCallTones();
      await unregisterDevicePushToken();
      disconnectMobileSocket();
      await logoutFromServer(currentToken);
      await signOutFromGoogle();
      await clearStoredSession();
    } catch {
      setError(null);
    } finally {
      // Drop every in-memory cache entry so no previous-account data can
      // be rendered for the next sign-in. Per-user persistent files stay
      // on disk, keyed by user id, for later offline use by that account.
      clearAllMemoryCaches();
      clearVideoMetaCache();
      clearDecryptedAttachmentCache();
      dispatch(clearUser());
      dispatch(baseApi.util.resetApiState());
      applySession(null);
      setStatus('unauthenticated');
    }
  }, [applySession, dispatch, session?.accessToken]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const updateSessionUser = useCallback((partial: Partial<AuthUser>) => {
    setSession((prev) => {
      if (!prev) return prev;
      const next: AuthSession = {
        ...prev,
        user: {
          ...prev.user,
          ...partial,
        },
      };
      void saveStoredSession(next).catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      isLoading: status === 'loading',
      isAuthenticated: status === 'authenticated',
      isSigningIn,
      error,
      signInWithGoogle,
      updateSessionUser,
      signOut,
      clearError,
    }),
    [
      status,
      session,
      isSigningIn,
      error,
      signInWithGoogle,
      updateSessionUser,
      signOut,
      clearError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);

  if (!value) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }

  return value;
}
