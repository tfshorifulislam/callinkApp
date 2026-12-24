import { Redirect } from 'expo-router';

import { useAuth } from '@/providers/auth-provider';

export default function OAuthCallbackScreen() {
  const { isAuthenticated } = useAuth();

  if (isAuthenticated) {
    return <Redirect href="/" />;
  }

  return <Redirect href="/login" />;
}
