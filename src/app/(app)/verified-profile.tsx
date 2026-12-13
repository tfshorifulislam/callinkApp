import { SymbolView } from 'expo-symbols';
import { useRouter } from 'expo-router';
import { useEffect, useState, type ComponentProps } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import {
  getMemoryCachedProfile,
  loadCachedProfile,
} from '@/services/cache/offline-cache';
import type { UserProfile } from '@/types/chat';

type Requirement = {
  number: number;
  title: string;
  description: string;
  name: ComponentProps<typeof SymbolView>['name'];
};

const REQUIREMENTS: Requirement[] = [
  {
    number: 1,
    title: 'Selfie Photo',
    description: 'A clear photo of your face.',
    name: {
      ios: 'camera.fill',
      android: 'photo_camera',
      web: 'photo_camera',
    },
  },
  {
    number: 2,
    title: 'NID Card (Front Side)',
    description: 'A clear photo of the front side of your National ID card.',
    name: {
      ios: 'creditcard.fill',
      android: 'badge',
      web: 'badge',
    },
  },
  {
    number: 3,
    title: 'NID Card (Back Side)',
    description: 'A clear photo of the back side of your National ID card.',
    name: {
      ios: 'creditcard.fill',
      android: 'badge',
      web: 'badge',
    },
  },
];

/**
 * Verified Profile information page. This screen intentionally has no
 * upload or submission flow yet and does not change any verification
 * status. The header uses the existing seal icon in Callink's primary
 * color (`#BFD535` via the theme).
 */
export default function VerifiedProfileScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  // Current-user header data: RAM-cache seed first, then the disk cache,
  // with the auth session as fallback. No network request is needed here.
  const [cachedProfile, setCachedProfile] = useState<UserProfile | null>(() =>
    getMemoryCachedProfile(userId)
  );

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadCachedProfile(userId).then((cached) => {
      if (!cancelled && cached) setCachedProfile(cached);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const displayName =
    cachedProfile?.name?.trim() || session?.user.name?.trim() || 'Your profile';
  const avatarUri =
    cachedProfile?.avatarUrl ?? session?.user.avatarUrl ?? null;
  const username = cachedProfile?.username?.trim();

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => router.back()}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
          <SymbolView
            name={{
              ios: 'chevron.left',
              android: 'arrow_back',
              web: 'arrow_back',
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>
          Verified Profile
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.profileCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.primary,
            },
          ]}>
          <AvatarBadge uri={avatarUri} name={displayName} size={64} />
          <View style={styles.profileTextWrap}>
            <View style={styles.nameRow}>
              <Text
                numberOfLines={2}
                style={[styles.userName, { color: theme.text }]}>
                {displayName}
              </Text>
              <SymbolView
                accessibilityLabel="Verified profile badge"
                name={{
                  ios: 'checkmark.seal.fill',
                  android: 'verified',
                  web: 'verified',
                }}
                size={20}
                tintColor={theme.primary}
              />
            </View>
            {username ? (
              <Text
                numberOfLines={1}
                style={[styles.username, { color: theme.textSecondary }]}>
                @{username}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.instructions}>
          <Text style={[styles.heading, { color: theme.text }]}>
            How to get verified:
          </Text>
          <Text style={[styles.intro, { color: theme.textSecondary }]}>
            To get your profile verified, you need to submit:
          </Text>
        </View>

        <View style={styles.requirementsList}>
          {REQUIREMENTS.map((requirement) => (
            <View
              key={requirement.number}
              style={[
                styles.requirementCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <View
                style={[
                  styles.numberBadge,
                  { backgroundColor: theme.primary },
                ]}>
                <Text
                  style={[
                    styles.numberText,
                    { color: theme.primaryForeground },
                  ]}>
                  {requirement.number}
                </Text>
              </View>
              <View
                style={[
                  styles.requirementIconWrap,
                  { backgroundColor: theme.brandSoft },
                ]}>
                <SymbolView
                  name={requirement.name}
                  size={22}
                  tintColor={theme.primary}
                />
              </View>
              <View style={styles.requirementTextWrap}>
                <Text style={[styles.requirementTitle, { color: theme.text }]}>
                  {requirement.title}
                </Text>
                <Text
                  style={[
                    styles.requirementDescription,
                    { color: theme.textSecondary },
                  ]}>
                  {requirement.description}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  title: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  content: { gap: 20, padding: 16, paddingBottom: 32 },
  profileCard: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 14,
    padding: 18,
  },
  profileTextWrap: { flex: 1, gap: 3, minWidth: 0 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  userName: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  username: { fontSize: 13, fontWeight: '600' },
  instructions: { gap: 8 },
  heading: { fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  intro: { fontSize: 14, lineHeight: 20 },
  requirementsList: { gap: 12 },
  requirementCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  numberBadge: {
    alignItems: 'center',
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  numberText: { fontSize: 14, fontWeight: '800' },
  requirementIconWrap: {
    alignItems: 'center',
    borderRadius: 14,
    height: 46,
    justifyContent: 'center',
    width: 46,
  },
  requirementTextWrap: { flex: 1, gap: 3, minWidth: 0 },
  requirementTitle: { fontSize: 16, fontWeight: '700' },
  requirementDescription: { fontSize: 13, lineHeight: 19 },
});
