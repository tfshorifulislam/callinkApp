export type AuthUser = {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  spaceOnboardingCompleted?: boolean;
};

export type AuthSession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  user: AuthUser;
};

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export type AuthErrorCode =
  | 'not_configured'
  | 'network'
  | 'cancelled'
  | 'invalid_session'
  | 'storage'
  | 'unknown';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}
