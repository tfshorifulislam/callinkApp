import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AuthSession, AuthStatus, AuthUser } from '@/types/auth';

export type AuthState = {
  status: AuthStatus;
  session: AuthSession | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
};

const initialState: AuthState = {
  status: 'loading',
  session: null,
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setAuthLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload;
    },
    setAuthStatus: (state, action: PayloadAction<AuthStatus>) => {
      state.status = action.payload;
      state.isAuthenticated = action.payload === 'authenticated';
      state.isLoading = action.payload !== 'loading';
    },
    setSession: (state, action: PayloadAction<AuthSession | null>) => {
      state.session = action.payload;
      state.user = action.payload?.user ?? null;
      state.isAuthenticated = action.payload !== null;
      state.isLoading = false;
      state.status = action.payload ? 'authenticated' : 'unauthenticated';
      state.error = null;
    },
    setAuthUser: (state, action: PayloadAction<AuthUser>) => {
      state.user = action.payload;
      if (state.session) {
        state.session.user = action.payload;
      }
    },
    setAuthError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload;
    },
    clearAuth: (state) => {
      state.session = null;
      state.user = null;
      state.isAuthenticated = false;
      state.isLoading = false;
      state.status = 'unauthenticated';
      state.error = null;
    },
  },
});

export const {
  setAuthLoading,
  setAuthStatus,
  setSession,
  setAuthUser,
  setAuthError,
  clearAuth,
} = authSlice.actions;

export default authSlice.reducer;
