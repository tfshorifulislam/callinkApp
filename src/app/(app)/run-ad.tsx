import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { DetailPageSkeleton } from '@/components/shared/SkeletonLayouts';
import { useTheme } from '@/hooks/use-theme';
import {
  cancelAdCampaign,
  createAdCampaign,
  getMyAdCampaigns,
  getMyAdPosts,
  updateAdCampaign,
  type AdCampaign,
  type EligibleAdPost,
} from '@/services/api/ads.api';
import { resolveStatusMediaUrl } from '@/services/api/statuses.api';

type ThemeColors = ReturnType<typeof useTheme>;

const PAGE_LIMIT = 10;
const DURATION_OPTIONS = [7, 14, 30] as const;

function formatDate(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  return new Date(time).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function statusLabel(campaign: AdCampaign): string {
  switch (campaign.effectiveStatus) {
    case 'pending':
      return 'Pending';
    case 'active':
      return 'Active';
    case 'paused':
      return 'Paused';
    case 'completed':
      return 'Completed';
    case 'rejected':
      return 'Rejected';
    case 'cancelled':
      return 'Cancelled';
  }
}

function PostThumb({
  post,
  size,
}: {
  post: EligibleAdPost;
  size: number;
}) {
  const theme = useTheme();
  const imageUrl =
    post.type === 'image'
      ? resolveStatusMediaUrl(post.imageUrl) ?? post.imageUrl ?? undefined
      : undefined;
  if (imageUrl) {
    return (
      <ManagedRemoteImage
        cacheKey={`ad-post:${post.id}`}
        url={imageUrl}
        scope="status"
        contentFit="cover"
        style={{ borderRadius: 10, height: size, width: size }}
      />
    );
  }
  return (
    <View
      style={[
        styles.thumbFallback,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
          height: size,
          width: size,
        },
      ]}>
      <SymbolView
        name={{
          ios:
            post.type === 'video'
              ? 'play.rectangle.fill'
              : post.type === 'audio'
                ? 'headphones'
                : 'doc.text.fill',
          android:
            post.type === 'video'
              ? 'smart_display'
              : post.type === 'audio'
                ? 'headphones'
                : 'article',
          web:
            post.type === 'video'
              ? 'smart_display'
              : post.type === 'audio'
                ? 'headphones'
                : 'article',
        }}
        size={Math.round(size * 0.45)}
        tintColor={theme.textSecondary}
      />
    </View>
  );
}

function CampaignCard({
  campaign,
  postSnippet,
  theme,
  onPause,
  onResume,
  onCancel,
}: {
  campaign: AdCampaign;
  postSnippet: string;
  theme: ThemeColors;
  onPause: (campaign: AdCampaign) => void;
  onResume: (campaign: AdCampaign) => void;
  onCancel: (campaign: AdCampaign) => void;
}) {
  const statusColor =
    campaign.effectiveStatus === 'active'
      ? theme.primary
      : campaign.effectiveStatus === 'rejected'
        ? theme.error
        : theme.textSecondary;
  return (
    <View
      style={[
        styles.campaignCard,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
      ]}>
      <View style={styles.campaignTop}>
        <Text
          numberOfLines={1}
          style={[styles.campaignSnippet, { color: theme.text }]}>
          {postSnippet}
        </Text>
        <View
          style={[
            styles.statusPill,
            { borderColor: statusColor },
          ]}>
          <Text style={[styles.statusPillText, { color: statusColor }]}>
            {statusLabel(campaign)}
          </Text>
        </View>
      </View>
      <Text style={[styles.campaignMeta, { color: theme.textSecondary }]}>
        {formatDate(campaign.startAt)} – {formatDate(campaign.endAt)} ·{' '}
        {campaign.impressions.toLocaleString('en-US')} impressions ·{' '}
        {campaign.clicks.toLocaleString('en-US')} clicks · budget{' '}
        {campaign.budget.toLocaleString('en-US')}
      </Text>
      {campaign.effectiveStatus === 'active' ||
      campaign.effectiveStatus === 'paused' ? (
        <View style={styles.campaignActions}>
          {campaign.effectiveStatus === 'active' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pause campaign"
              hitSlop={6}
              onPress={() => onPause(campaign)}
              style={[styles.smallButton, { borderColor: theme.border }]}>
              <Text style={[styles.smallButtonText, { color: theme.text }]}>
                Pause
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Resume campaign"
              hitSlop={6}
              onPress={() => onResume(campaign)}
              style={[styles.smallButton, { borderColor: theme.border }]}>
              <Text style={[styles.smallButtonText, { color: theme.text }]}>
                Resume
              </Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel campaign"
            hitSlop={6}
            onPress={() => onCancel(campaign)}
            style={[styles.smallButton, { borderColor: theme.border }]}>
            <Text style={[styles.smallButtonText, { color: theme.error }]}>
              Cancel
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export default function RunAdScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [posts, setPosts] = useState<EligibleAdPost[]>([]);
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [budgetText, setBudgetText] = useState('1000');
  const [durationDays, setDurationDays] = useState<number>(7);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [postsRes, campaignsRes] = await Promise.all([
        getMyAdPosts({ page: 1, limit: PAGE_LIMIT }),
        getMyAdCampaigns({ page: 1, limit: PAGE_LIMIT }),
      ]);
      setPosts(postsRes.items);
      setCampaigns(campaignsRes.items);
      setError(null);
    } catch {
      setError("Couldn't load your posts");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const selectedPost = useMemo(
    () => posts.find((post) => post.id === selectedPostId) ?? null,
    [posts, selectedPostId]
  );

  const postSnippetById = useMemo(() => {
    const map = new Map<string, string>();
    for (const post of posts) {
      const snippet = post.textContent?.trim();
      map.set(
        post.id,
        snippet
          ? snippet.length > 60
            ? `${snippet.slice(0, 60)}…`
            : snippet
          : post.type === 'video'
            ? 'Video post'
            : post.type === 'audio'
              ? 'Audio post'
              : post.type === 'image'
                ? 'Photo post'
                : 'Post'
      );
    }
    return map;
  }, [posts]);

  const handleSubmit = useCallback(async () => {
    if (!selectedPost) return;
    const budget = Number.parseInt(budgetText.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(budget) || budget < 100 || budget > 100000) {
      Alert.alert(
        'Invalid budget',
        'Enter a whole number of impressions between 100 and 100,000.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const startAt = new Date();
      const endAt = new Date(
        startAt.getTime() + durationDays * 24 * 60 * 60 * 1000
      );
      await createAdCampaign({
        postId: selectedPost.id,
        budget,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      });
      setSelectedPostId(null);
      await load();
      Alert.alert(
        'Campaign submitted',
        'Your campaign is pending review. It will go live once approved by the beeSky team.'
      );
    } catch (err) {
      Alert.alert(
        'Could not create campaign',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }, [selectedPost, budgetText, durationDays, load]);

  const handlePause = useCallback(
    async (campaign: AdCampaign) => {
      try {
        const updated = await updateAdCampaign(campaign.id, {
          status: 'paused',
        });
        setCampaigns((prev) =>
          prev.map((entry) => (entry.id === updated.id ? updated : entry))
        );
      } catch (err) {
        Alert.alert(
          'Could not pause campaign',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    },
    []
  );

  const handleResume = useCallback(
    async (campaign: AdCampaign) => {
      try {
        const updated = await updateAdCampaign(campaign.id, {
          status: 'active',
        });
        setCampaigns((prev) =>
          prev.map((entry) => (entry.id === updated.id ? updated : entry))
        );
      } catch (err) {
        Alert.alert(
          'Could not resume campaign',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    },
    []
  );

  const handleCancel = useCallback(
    (campaign: AdCampaign) => {
      Alert.alert(
        'Cancel campaign?',
        'This sponsored campaign will stop running.',
        [
          { text: 'Keep campaign', style: 'cancel' },
          {
            text: 'Cancel campaign',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  const updated = await cancelAdCampaign(campaign.id);
                  setCampaigns((prev) =>
                    prev.map((entry) =>
                      entry.id === updated.id ? updated : entry
                    )
                  );
                } catch (err) {
                  Alert.alert(
                    'Could not cancel campaign',
                    err instanceof Error ? err.message : 'Please try again.'
                  );
                }
              })();
            },
          },
        ]
      );
    },
    []
  );

  const renderPost = useCallback(
    ({ item }: { item: EligibleAdPost }) => {
      const selected = item.id === selectedPostId;
      const snippet = postSnippetById.get(item.id) ?? 'Post';
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Promote post: ${snippet}`}
          accessibilityState={{ disabled: item.hasLiveCampaign }}
          disabled={item.hasLiveCampaign}
          onPress={() =>
            setSelectedPostId((prev) => (prev === item.id ? null : item.id))
          }
          style={({ pressed }) => [
            styles.postRow,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: selected ? theme.primary : theme.border,
              opacity: item.hasLiveCampaign ? 0.55 : pressed ? 0.7 : 1,
            },
          ]}>
          <PostThumb post={item} size={52} />
          <View style={styles.postRowText}>
            <Text
              numberOfLines={2}
              style={[styles.postSnippet, { color: theme.text }]}>
              {snippet}
            </Text>
            <Text
              style={[styles.postMeta, { color: theme.textSecondary }]}>
              {item.hasLiveCampaign
                ? 'Campaign exists'
                : `${item.type} · ${formatDate(item.createdAt)}`}
            </Text>
          </View>
          <SymbolView
            name={
              selected
                ? {
                    ios: 'checkmark.circle.fill',
                    android: 'check_circle',
                    web: 'check_circle',
                  }
                : {
                    ios: 'circle',
                    android: 'radio_button_unchecked',
                    web: 'radio_button_unchecked',
                  }
            }
            size={22}
            tintColor={selected ? theme.primary : theme.textSecondary}
          />
        </Pressable>
      );
    },
    [postSnippetById, selectedPostId, theme]
  );

  const listHeader = (
    <View style={styles.listHeader}>
      <Text style={[styles.note, { color: theme.textSecondary }]}>
        Campaigns are reviewed by beeSky before they go live. No payment
        is taken in this version — a campaign only starts delivering
        after approval.
      </Text>
      <Text style={[styles.sectionHeading, { color: theme.text }]}>
        Your Posts
      </Text>
      {posts.length === 0 && !loading ? (
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          You have no published posts to promote yet.
        </Text>
      ) : null}
    </View>
  );

  const listFooter = (
    <View style={styles.footerSpacer}>
      {selectedPost ? (
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
          <Text style={[styles.sectionHeading, { color: theme.text }]}>
            Promote this post
          </Text>
          <View style={styles.previewRow}>
            <PostThumb post={selectedPost} size={72} />
            <View style={styles.postRowText}>
              <Text
                numberOfLines={3}
                style={[styles.postSnippet, { color: theme.text }]}>
                {postSnippetById.get(selectedPost.id) ?? 'Post'}
              </Text>
              <Text
                style={[styles.postMeta, { color: theme.textSecondary }]}>
                {selectedPost.type} · {formatDate(selectedPost.createdAt)}
              </Text>
            </View>
          </View>

          <Text style={[styles.fieldLabel, { color: theme.text }]}>
            Impression budget
          </Text>
          <TextInput
            accessibilityLabel="Impression budget"
            keyboardType="number-pad"
            onChangeText={setBudgetText}
            placeholder="1000"
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.budgetInput,
              {
                borderColor: theme.border,
                color: theme.text,
              },
            ]}
            value={budgetText}
          />
          <Text style={[styles.fieldHint, { color: theme.textSecondary }]}>
            Maximum number of times this sponsored post can be shown
            (100 – 100,000).
          </Text>

          <Text style={[styles.fieldLabel, { color: theme.text }]}>
            Duration
          </Text>
          <View style={styles.durationRow}>
            {DURATION_OPTIONS.map((days) => {
              const active = days === durationDays;
              return (
                <Pressable
                  key={days}
                  accessibilityRole="button"
                  accessibilityLabel={`${days} days`}
                  accessibilityState={{ selected: active }}
                  onPress={() => setDurationDays(days)}
                  style={({ pressed }) => [
                    styles.durationChip,
                    {
                      backgroundColor: active
                        ? theme.primary
                        : theme.background,
                      borderColor: active ? theme.primary : theme.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.durationChipText,
                      {
                        color: active
                          ? theme.primaryForeground
                          : theme.text,
                      },
                    ]}>
                    {days} days
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Submit campaign for review"
            disabled={submitting}
            onPress={() => void handleSubmit()}
            style={({ pressed }) => [
              styles.submitButton,
              {
                backgroundColor: theme.primary,
                opacity: submitting ? 0.6 : pressed ? 0.75 : 1,
              },
            ]}>
            {submitting ? (
              <ActivityIndicator
                size="small"
                color={theme.primaryForeground}
              />
            ) : (
              <Text
                style={[
                  styles.submitButtonText,
                  { color: theme.primaryForeground },
                ]}>
                Submit for review
              </Text>
            )}
          </Pressable>
        </View>
      ) : null}

      <Text style={[styles.sectionHeading, { color: theme.text }]}>
        Your Campaigns
      </Text>
      {campaigns.length === 0 ? (
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          No campaigns yet. Select one of your posts above to create
          your first sponsored campaign.
        </Text>
      ) : (
        campaigns.map((campaign) => (
          <CampaignCard
            key={campaign.id}
            campaign={campaign}
            postSnippet={
              postSnippetById.get(campaign.postId) ?? 'Promoted post'
            }
            theme={theme}
            onPause={(entry) => void handlePause(entry)}
            onResume={(entry) => void handleResume(entry)}
            onCancel={handleCancel}
          />
        ))
      )}
    </View>
  );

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
        <Text style={[styles.title, { color: theme.text }]}>Run Ad</Text>
      </View>

      {loading && posts.length === 0 ? (
        <DetailPageSkeleton sections={3} />
      ) : error && posts.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <Pressable
            onPress={() => {
              setLoading(true);
              void load();
            }}
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(item) => item.id}
          renderItem={renderPost}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      )}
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
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, lineHeight: 19 },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  listContent: { padding: 16, paddingBottom: 32 },
  listHeader: { gap: 10, marginBottom: 12 },
  note: { fontSize: 13, lineHeight: 19 },
  sectionHeading: { fontSize: 17, fontWeight: '700', marginTop: 4 },
  separator: { height: 10 },
  postRow: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 10,
  },
  thumbFallback: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  postRowText: { flex: 1, gap: 3 },
  postSnippet: { fontSize: 14, fontWeight: '600' },
  postMeta: { fontSize: 12 },
  footerSpacer: { gap: 10, marginTop: 20 },
  formCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 16,
  },
  previewRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  fieldLabel: { fontSize: 14, fontWeight: '700', marginTop: 4 },
  fieldHint: { fontSize: 12 },
  budgetInput: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  durationRow: { flexDirection: 'row', gap: 8 },
  durationChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  durationChipText: { fontSize: 14, fontWeight: '600' },
  submitButton: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 12,
  },
  submitButtonText: { fontSize: 15, fontWeight: '700' },
  campaignCard: {
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
    padding: 14,
  },
  campaignTop: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  campaignSnippet: { flex: 1, fontSize: 14, fontWeight: '600' },
  statusPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  statusPillText: { fontSize: 12, fontWeight: '700' },
  campaignMeta: { fontSize: 12, lineHeight: 17 },
  campaignActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  smallButton: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  smallButtonText: { fontSize: 13, fontWeight: '600' },
});
