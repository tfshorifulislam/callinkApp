import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { UserProfile, PublicUser } from '@/types/chat';

export type UserState = {
  profile: UserProfile | null;
  viewingProfile: PublicUser | null;
  isLoading: boolean;
  error: string | null;
};

const initialState: UserState = {
  profile: null,
  viewingProfile: null,
  isLoading: false,
  error: null,
};

export const userSlice = createSlice({
  name: 'user',
  initialState,
  reducers: {
    setProfile: (state, action: PayloadAction<UserProfile | null>) => {
      state.profile = action.payload;
      state.isLoading = false;
      state.error = null;
    },
    setProfileLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload;
    },
    setProfileError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload;
      state.isLoading = false;
    },
    setViewingProfile: (state, action: PayloadAction<PublicUser | null>) => {
      state.viewingProfile = action.payload;
    },
    updateProfileField: (
      state,
      action: PayloadAction<Partial<UserProfile>>
    ) => {
      if (state.profile) {
        state.profile = { ...state.profile, ...action.payload };
      }
    },
    clearUser: (state) => {
      state.profile = null;
      state.viewingProfile = null;
      state.isLoading = false;
      state.error = null;
    },
  },
});

export const {
  setProfile,
  setProfileLoading,
  setProfileError,
  setViewingProfile,
  updateProfileField,
  clearUser,
} = userSlice.actions;

export default userSlice.reducer;
