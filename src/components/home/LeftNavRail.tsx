import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

// import { CallinkMark } from '@/components/brand/callink-logo';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';

export type HomeRailTab = 'chat' | 'status' | 'contacts' | 'groups' | 'favorites';

type NavItem = {
  id: HomeRailTab;
  label: string;
  ios: string;
  android: string;
};

const NAV_ITEMS: NavItem[] = [
  { id: 'chat', label: 'Chat', ios: 'bubble.left.and.bubble.right.fill', android: 'chat' },
  { id: 'status', label: 'Status', ios: 'circle.dashed', android: 'donut_large' },
  { id: 'contacts', label: 'Contacts', ios: 'person.2.fill', android: 'people' },
  { id: 'groups', label: 'Groups', ios: 'person.3.fill', android: 'groups' },
  { id: 'favorites', label: 'Favorites', ios: 'star.fill', android: 'star' },
];

type LeftNavRailProps = {
  activeTab: HomeRailTab;
  unreadTotal: number;
  onSelectTab: (tab: HomeRailTab) => void;
  onNewAction: () => void;
  onWritePost: () => void;
};

export function LeftNavRail({
  activeTab,
  unreadTotal,
  onSelectTab,
  onNewAction,
  onWritePost,
}: LeftNavRailProps) {
  const theme = useTheme();

  return (
    <View
      style={[
        styles.rail,
        {
          backgroundColor: theme.backgroundElement,
          borderRightColor: theme.border,
        },
      ]}>

      <View style={styles.navList}>
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <View key={item.id} style={styles.itemRow}>
              <View
                style={[
                  styles.activePill,
                  {
                    backgroundColor: active ? Brand.colors.primary : 'transparent',
                    height: active ? 24 : 0,
                  },
                ]}
              />
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: active }}
                onPress={() => onSelectTab(item.id)}
                style={({ pressed }) => [
                  styles.navButton,
                  {
                    backgroundColor: active ? Brand.colors.primary : theme.card,
                    borderColor: active ? Brand.colors.primaryRing : theme.border,
                  },
                  pressed && styles.pressed,
                ]}>
                <SymbolView
                  name={{
                    ios: item.ios as never,
                    android: item.android as never,
                    web: item.android as never,
                  }}
                  size={20}
                  tintColor={active ? Brand.colors.primaryForeground : theme.textSecondary}
                />
                {item.id === 'chat' && unreadTotal > 0 ? (
                  <View style={[styles.badge, { borderColor: theme.backgroundElement }]}>
                    <Text style={styles.badgeText}>
                      {unreadTotal > 99 ? '99+' : unreadTotal}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          );
        })}
      </View>

      <View style={styles.bottomActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chat or group"
          onPress={onNewAction}
          style={({ pressed }) => [
            styles.navButton,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
            },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'plus', android: 'add', web: 'add' }}
            size={22}
            tintColor={theme.text}
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Write post"
          onPress={onWritePost}
          style={({ pressed }) => [
            styles.navButton,
            {
              backgroundColor: Brand.colors.primary,
              borderColor: Brand.colors.primary,
            },
            pressed && { opacity: 0.85 },
          ]}>
          <SymbolView
            name={{ ios: 'square.and.pencil', android: 'edit', web: 'edit' }}
            size={20}
            tintColor={Brand.colors.primaryForeground}
          />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    alignItems: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
    paddingBottom: 14,
    paddingTop: 8,
    width: 64,
  },
  brandWrap: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  divider: {
    height: 1,
    marginVertical: 10,
    width: 30,
  },
  navList: {
    alignItems: 'center',
    flex: 1,
    gap: 12,
    paddingTop: 8,
    width: '100%',
  },
  itemRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    position: 'relative',
    width: '100%',
  },
  activePill: {
    borderBottomRightRadius: 4,
    borderTopRightRadius: 4,
    left: 0,
    position: 'absolute',
    width: 4,
  },
  navButton: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    height: 46,
    justifyContent: 'center',
    position: 'relative',
    width: 46,
  },
  badge: {
    alignItems: 'center',
    backgroundColor: '#DC2626',
    borderRadius: 999,
    borderWidth: 2,
    height: 18,
    justifyContent: 'center',
    minWidth: 18,
    paddingHorizontal: 4,
    position: 'absolute',
    right: -4,
    top: -4,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
  },
  bottomActions: {
    alignItems: 'center',
    paddingTop: 8,
  },
  pressed: {
    opacity: 0.75,
  },
});
