import type { AuthSession } from '@/types/auth';
import { AuthError } from '@/types/auth';

import { deleteStoredValue, getStoredValue, setStoredValue } from './session-storage';

const SESSION_KEY = 'callink.auth.session.v1';

function isAuthSession(value: unknown): value is AuthSession {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<AuthSession>;

  if (typeof candidate.accessToken !== 'string' || candidate.accessToken.length === 0) {
    return false;
  }

  if (typeof candidate.expiresAt !== 'number' || !Number.isFinite(candidate.expiresAt)) {
    return false;
  }

  if (candidate.expiresAt <= Date.now()) {
    return false;
  }

  if (!candidate.user || typeof candidate.user !== 'object') {
    return false;
  }

  if (typeof candidate.user.id !== 'string' || candidate.user.id.length === 0) {
    return false;
  }

  if (typeof candidate.user.name !== 'string') {
    return false;
  }

  if (candidate.refreshToken !== undefined && typeof candidate.refreshToken !== 'string') {
    return false;
  }

  if (candidate.user.email !== undefined && typeof candidate.user.email !== 'string') {
    return false;
  }

  if (candidate.user.avatarUrl !== undefined && typeof candidate.user.avatarUrl !== 'string') {
    return false;
  }

  if (
    candidate.user.spaceOnboardingCompleted !== undefined &&
    typeof candidate.user.spaceOnboardingCompleted !== 'boolean'
  ) {
    return false;
  }

  return true;
}

export function isSessionValid(session: AuthSession | null | undefined): session is AuthSession {
  return isAuthSession(session);
}

function parseSession(raw: string | null): AuthSession | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    return isAuthSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function loadStoredSession(): Promise<AuthSession | null> {
  const raw = await getStoredValue(SESSION_KEY);
  const session = parseSession(raw);

  if (raw && !session) {
    await deleteStoredValue(SESSION_KEY);
  }

  return session;
}

export async function saveStoredSession(session: AuthSession): Promise<void> {
  if (!isSessionValid(session)) {
    throw new AuthError('invalid_session', 'The authentication session is invalid or has expired.');
  }

  await setStoredValue(SESSION_KEY, JSON.stringify(session));
}

export async function clearStoredSession(): Promise<void> {
  await deleteStoredValue(SESSION_KEY);
}
