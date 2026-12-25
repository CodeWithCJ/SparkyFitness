import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeBottomTabNavigator } from '@bottom-tabs/react-navigation';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useCSSVariable } from 'uniwind';
import { createIOSNativeHeaderOptions } from '../utils/nativeHeaderItems';
import DashboardScreen from '../screens/DashboardScreen';
import DiaryScreen from '../screens/DiaryScreen';
import LibraryScreen from '../screens/LibraryScreen';
import SettingsScreen from '../screens/SettingsScreen';
import RecipesTabScreen from '../screens/RecipesTabScreen';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import type { TabParamList } from '../types/navigation';
import {
  useBottomTabBarHeight,
  type AppleIcon,
} from 'react-native-bottom-tabs';
import { withErrorBoundary } from './ScreenErrorBoundary';
import ActiveWorkoutBar, {
  setActiveWorkoutBarTabBarHeight,
} from './ActiveWorkoutBar';
import HideableTabBar from './HideableTabBar';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';
import CustomTabBar from './CustomTabBar';
import { useNativeTabBarMinimize } from '../hooks/useNativeTabBarMinimize';
import { ReadableWidthLayout } from './ReadableWidthLayout';
import WhatsNewBanner, {
  WhatsNewBannerContent,
  useWhatsNewBannerState,
} from './WhatsNewBanner';
import { AnnouncementModal } from './AnnouncementModal';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useConfirmedVerticalBar } from '../hooks/useVerticalBar';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { useTranslation } from 'react-i18next';

export const NON_ADD_TABS = [
  'Dashboard',
  'Diary',
  'Library',
  'Settings',
] as const;
export type NonAddTabName = (typeof NON_ADD_TABS)[number];
const ADD_TAB_ICON: AppleIcon = { sfSymbol: 'plus' };

type TabTrackingProps = {
  rememberActiveTab: (routeName: string) => void;
  getLastActiveTab: () => NonAddTabName;
};

function resolveColor(value: string, fallback: string) {
  return value && value !== 'unset' ? value : fallback;
}

const AddRedirectScreen = ({
  getLastActiveTab,
}: {
  getLastActiveTab: () => NonAddTabName;
}) => {
  const navigation = useNavigation();

  useFocusEffect(
    React.useCallback(() => {
      const frame = requestAnimationFrame(() => {
        navigation.navigate(getLastActiveTab() as never);
      });

      return () => cancelAnimationFrame(frame);
    }, [getLastActiveTab, navigation])
  );

  return null;
};

// Tab screens — no Go Back (tab bar provides navigation)
const SafeDashboard = withErrorBoundary(DashboardScreen, 'Dashboard');
const SafeDiary = withErrorBoundary(DiaryScreen, 'Diary');
const SafeLibrary = withErrorBoundary(LibraryScreen, 'Library');
const SafeSettings = withErrorBoundary(SettingsScreen, 'Settings');
const SafeRecipesTab = withErrorBoundary(RecipesTabScreen, 'RecipesTab');

/** Whether the Recipes tab takes the Library tab's place (Settings →
 * Features). The route stays `Library`, so links and the last-tab memory are
 * unchanged; only its root screen, label and icon follow the switch. */
const RECIPES_TAB_ICONS = { Library: 'food' } as const;

function useRecipesTabOn(): boolean {
  return useMobileFeatures().isEnabled('recipesTab');
}

/** The Library tab's root: the recipe library while the Recipes tab is on. */
function LibraryTabRoot(props: React.ComponentProps<typeof SafeLibrary>) {
  return useRecipesTabOn() ? <SafeRecipesTab /> : <SafeLibrary {...props} />;
}

// Native iOS Tab Navigator (iOS 26+ Liquid Glass)
const NativeTab = createNativeBottomTabNavigator<TabParamList>();

// Fallback Tab Navigator (Android / iOS < 26)
const FallbackTab = createBottomTabNavigator<TabParamList>();

// Centres each native tab's content on wide windows (iPad); see
// ReadableWidthLayout. Native tabs skip HorizontalInsetsFrame, so these screens
// pad the side insets themselves.
function renderReadableWidthScreen({
  children,
  route,
}: {
  children: React.ReactElement;
  route: { name: string };
}) {
  // Side insets keep tab screens clear of iPhone Duo's vertical bar; the
  // readable column centres them on wide windows (iPad).
  return (
    <ScreenSideInsets>
      <ReadableWidthLayout routeName={route.name}>
        {children}
      </ReadableWidthLayout>
    </ScreenSideInsets>
  );
}

// The fallback tab bar (Android, iOS below 26 or with Liquid Glass off) sits
// inside App.tsx's HorizontalInsetsFrame, which already pads the side insets,
// so its screens only take the readable column.
function renderFallbackTabScreen({
  children,
  route,
}: {
  children: React.ReactElement;
  route: { name: string };
}) {
  return (
    <ReadableWidthLayout routeName={route.name}>{children}</ReadableWidthLayout>
  );
}

type DashboardStackParamList = {
  DashboardRoot: undefined;
};
type DiaryStackParamList = {
  DiaryRoot: { selectedDate?: string } | undefined;
};
type LibraryStackParamList = { LibraryRoot: undefined };
type SettingsStackParamList = { SettingsRoot: undefined };

/**
 * Keeps a tab screen's content clear of the vertical bar iPhone Duo presents on
 * one side. Left and right only: the native header and tab bar own the top and
 * bottom. A plain padded View, not a native SafeAreaView: wrapping the screen
 * in the native one stops UIKit seeing the scroll view's top edge, which drops
 * the large title and its collapse-on-scroll.
 */
const ScreenSideInsets = ({ children }: { children: React.ReactNode }) => {
  const { left, right } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingLeft: left, paddingRight: right }}>
      {children}
    </View>
  );
};
const DashboardStack = createNativeStackNavigator<DashboardStackParamList>();
const DiaryStack = createNativeStackNavigator<DiaryStackParamList>();
const LibraryStack = createNativeStackNavigator<LibraryStackParamList>();
const SettingsStack = createNativeStackNavigator<SettingsStackParamList>();

const NativeTabsOverlayContext = React.createContext<ReturnType<
  typeof useWhatsNewBannerState
> | null>(null);

/**
 * iOS native tabs don't expose a `tabBar` render prop, so banners are
 * rendered inside each native tab scene. The library's measured tab-bar
 * height keeps the overlay directly above the native bar on every device.
 */
function NativeTabsBannerOverlay() {
  const whatsNewState = React.useContext(NativeTabsOverlayContext);
  const tabBarHeight = useBottomTabBarHeight();
  React.useEffect(() => {
    setActiveWorkoutBarTabBarHeight(tabBarHeight);
  }, [tabBarHeight]);

  if (!whatsNewState) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        bottom: tabBarHeight,
        left: 0,
        right: 0,
        zIndex: 50,
      }}
    >
      <WhatsNewBannerContent presentation="glass" state={whatsNewState} />
    </View>
  );
}

function DashboardStackScreen() {
  const { t } = useTranslation();
  const { defaultColor } = useHeaderActionColors();
  const textPrimary = useCSSVariable('--color-text-primary') as string;
  const screenOptions = React.useMemo(
    () => createIOSNativeHeaderOptions(defaultColor, textPrimary),
    [defaultColor, textPrimary]
  );

  return (
    <View className="flex-1">
      <DashboardStack.Navigator
        screenOptions={screenOptions}
        screenLayout={renderReadableWidthScreen}
      >
        <DashboardStack.Screen
          name="DashboardRoot"
          component={SafeDashboard as React.ComponentType}
          options={{
            title: t('navigation.dashboard', { defaultValue: 'Dashboard' }),
            headerBackTitle: t('navigation.dashboard', {
              defaultValue: 'Dashboard',
            }),
          }}
        />
      </DashboardStack.Navigator>
      <NativeTabsBannerOverlay />
    </View>
  );
}

function DiaryStackScreen() {
  const { t } = useTranslation();
  const { defaultColor } = useHeaderActionColors();
  const textPrimary = useCSSVariable('--color-text-primary') as string;
  const screenOptions = React.useMemo(
    () => createIOSNativeHeaderOptions(defaultColor, textPrimary),
    [defaultColor, textPrimary]
  );

  return (
    <View className="flex-1">
      <DiaryStack.Navigator
        screenOptions={screenOptions}
        screenLayout={renderReadableWidthScreen}
      >
        <DiaryStack.Screen
          name="DiaryRoot"
          component={SafeDiary as React.ComponentType}
          options={{
            title: t('navigation.diary', { defaultValue: 'Diary' }),
            headerBackTitle: t('navigation.diary', { defaultValue: 'Diary' }),
          }}
        />
      </DiaryStack.Navigator>
      <NativeTabsBannerOverlay />
    </View>
  );
}

function LibraryStackScreen() {
  const { t } = useTranslation();
  const recipesTabOn = useRecipesTabOn();
  const recipesTitle = t('recipes.tab.title', { defaultValue: 'Recipes' });
  const { defaultColor } = useHeaderActionColors();
  const textPrimary = useCSSVariable('--color-text-primary') as string;
  const screenOptions = React.useMemo(
    () => createIOSNativeHeaderOptions(defaultColor, textPrimary),
    [defaultColor, textPrimary]
  );

  return (
    <View className="flex-1">
      <LibraryStack.Navigator
        screenOptions={screenOptions}
        screenLayout={renderReadableWidthScreen}
      >
        <LibraryStack.Screen
          name="LibraryRoot"
          component={LibraryTabRoot as React.ComponentType}
          options={{
            title: t('navigation.library', { defaultValue: 'Library' }),
            headerBackTitle: t('navigation.library', {
              defaultValue: 'Library',
            }),
            // The Recipes tab takes this tab's place while it is on.
            ...(recipesTabOn
              ? { title: recipesTitle, headerBackTitle: recipesTitle }
              : null),
          }}
        />
      </LibraryStack.Navigator>
      <NativeTabsBannerOverlay />
    </View>
  );
}

function SettingsStackScreen() {
  const { t } = useTranslation();
  const { defaultColor } = useHeaderActionColors();
  const textPrimary = useCSSVariable('--color-text-primary') as string;
  const screenOptions = React.useMemo(
    () => createIOSNativeHeaderOptions(defaultColor, textPrimary),
    [defaultColor, textPrimary]
  );

  return (
    <View className="flex-1">
      <SettingsStack.Navigator
        screenOptions={screenOptions}
        screenLayout={renderReadableWidthScreen}
      >
        <SettingsStack.Screen
          name="SettingsRoot"
          component={SafeSettings as React.ComponentType}
          options={{
            title: t('navigation.settings', { defaultValue: 'Settings' }),
            headerBackTitle: t('navigation.settings', {
              defaultValue: 'Settings',
            }),
          }}
        />
      </SettingsStack.Navigator>
      <NativeTabsBannerOverlay />
    </View>
  );
}

export function NativeTabsLayout({
  onAddPress,
  rememberActiveTab,
  getLastActiveTab,
}: { onAddPress?: () => void } & TabTrackingProps) {
  const { t } = useTranslation();
  const [primary, tabActive, tabInactive] = useCSSVariable([
    '--color-accent-primary',
    '--color-tab-active',
    '--color-tab-inactive',
  ]) as [string, string, string];
  const activeTintColor = resolveColor(
    tabActive,
    resolveColor(primary, '#0A84FF')
  );
  const inactiveTintColor = resolveColor(tabInactive, '#8E8E93');
  const whatsNewState = useWhatsNewBannerState();
  // Hide the Add tab only on a confirmed vertical bar, where the native
  // detached Add button replaces it. Not on side insets (a notched iPhone has
  // them with a horizontal bar) and not on a guess: until the system has said so
  // the tab stays, so there is never a moment with no Add control at all.
  const hasSideBar = useConfirmedVerticalBar();
  const recipesTabOn = useRecipesTabOn();
  const minimizeBehavior = useNativeTabBarMinimize();

  return (
    <NativeTabsOverlayContext.Provider value={whatsNewState}>
      <NativeTab.Navigator
        // Start on the last active tab so toggling the Liquid Glass tab bar —
        // which swaps and remounts this navigator — keeps the user on the tab
        // they came from. Defaults to Dashboard on a cold start.
        initialRouteName={getLastActiveTab()}
        minimizeBehavior={minimizeBehavior}
        tabBarActiveTintColor={activeTintColor}
        tabBarInactiveTintColor={inactiveTintColor}
        screenListeners={{
          state: (event) => {
            useTabBarVisibilityStore.getState().setHidden(false);
            const state = event.data?.state;
            if (!state?.routes) return;
            const route = state.routes[state.index ?? 0];
            if (route) rememberActiveTab(route.name);
          },
        }}
      >
        <NativeTab.Screen
          name="Dashboard"
          component={DashboardStackScreen}
          options={{
            tabBarLabel: t('navigation.dashboard', {
              defaultValue: 'Dashboard',
            }),
            tabBarIcon: () =>
              ({ sfSymbol: 'square.grid.2x2.fill' }) as unknown as AppleIcon,
          }}
        />
        <NativeTab.Screen
          name="Diary"
          component={DiaryStackScreen}
          options={{
            tabBarLabel: t('navigation.diary', { defaultValue: 'Diary' }),
            tabBarIcon: () =>
              ({ sfSymbol: 'book.fill' }) as unknown as AppleIcon,
          }}
        />
        <NativeTab.Screen
          name="Library"
          component={LibraryStackScreen}
          options={{
            tabBarLabel: recipesTabOn
              ? t('recipes.tab.title', { defaultValue: 'Recipes' })
              : t('navigation.library', { defaultValue: 'Library' }),
            tabBarIcon: () =>
              ({
                sfSymbol: recipesTabOn ? 'fork.knife' : 'books.vertical.fill',
              }) as unknown as AppleIcon,
          }}
        />
        <NativeTab.Screen
          name="Settings"
          component={SettingsStackScreen}
          options={{
            tabBarLabel: t('navigation.settings', { defaultValue: 'Settings' }),
            tabBarIcon: () =>
              ({ sfSymbol: 'gearshape.fill' }) as unknown as AppleIcon,
          }}
        />
        {/* Last on purpose: the search-role tab is the detached button at the
            trailing end of the Liquid Glass bar, and built against the iOS 27
            SDK it stayed inline when declared between the other tabs. */}
        <NativeTab.Screen
          name="Add"
          options={{
            tabBarLabel: t('navigation.add', { defaultValue: 'Add' }),
            tabBarIcon: () => ADD_TAB_ICON,
            role: 'search',
            tabBarItemHidden: hasSideBar,
            preventsDefault: true,
          }}
          listeners={{
            tabPress: (e) => {
              e.preventDefault();
              onAddPress?.();
            },
          }}
        >
          {() => <AddRedirectScreen getLastActiveTab={getLastActiveTab} />}
        </NativeTab.Screen>
      </NativeTab.Navigator>
    </NativeTabsOverlayContext.Provider>
  );
}

export function FallbackTabsLayout({
  onAddPress,
  rememberActiveTab,
  getLastActiveTab,
}: { onAddPress?: () => void } & TabTrackingProps) {
  const { t } = useTranslation();
  const recipesTabOn = useRecipesTabOn();
  const libraryTabLabel = recipesTabOn
    ? t('recipes.tab.title', { defaultValue: 'Recipes' })
    : t('navigation.library', { defaultValue: 'Library' });
  // The AddSheet is rendered in App.tsx with proper props
  return (
    <FallbackTab.Navigator
      // Start on the last active tab so toggling the Liquid Glass tab bar —
      // which swaps and remounts this navigator — keeps the user on the tab
      // they came from. Defaults to Dashboard on a cold start.
      initialRouteName={getLastActiveTab()}
      screenListeners={{
        state: (event) => {
          useTabBarVisibilityStore.getState().setHidden(false);
          const state = event.data?.state;
          if (!state?.routes) return;
          const route = state.routes[state.index ?? 0];
          if (route) rememberActiveTab(route.name);
        },
      }}
      screenOptions={{
        headerShown: false,
      }}
      screenLayout={renderFallbackTabScreen}
      tabBar={(props) => (
        <HideableTabBar>
          <WhatsNewBanner reserveAddButtonClearance />
          <ActiveWorkoutBar variant="embedded" />
          <CustomTabBar
            {...props}
            iconOverrides={recipesTabOn ? RECIPES_TAB_ICONS : undefined}
          />
        </HideableTabBar>
      )}
    >
      <FallbackTab.Screen
        name="Dashboard"
        component={SafeDashboard}
        options={{
          tabBarLabel: t('navigation.dashboard', { defaultValue: 'Dashboard' }),
          tabBarAccessibilityLabel: t('navigation.dashboard', {
            defaultValue: 'Dashboard',
          }),
        }}
      />
      <FallbackTab.Screen
        name="Diary"
        component={SafeDiary}
        options={{
          tabBarLabel: t('navigation.diary', { defaultValue: 'Diary' }),
          tabBarAccessibilityLabel: t('navigation.diary', {
            defaultValue: 'Diary',
          }),
        }}
      />
      <FallbackTab.Screen
        name="Add"
        options={{
          tabBarLabel: t('navigation.add', { defaultValue: 'Add' }),
          tabBarAccessibilityLabel: t('navigation.add', {
            defaultValue: 'Add',
          }),
        }}
        listeners={{
          tabPress: (e) => {
            e.preventDefault();
            onAddPress?.();
          },
        }}
      >
        {() => <AddRedirectScreen getLastActiveTab={getLastActiveTab} />}
      </FallbackTab.Screen>
      <FallbackTab.Screen
        name="Library"
        component={LibraryTabRoot}
        options={{
          tabBarLabel: libraryTabLabel,
          tabBarAccessibilityLabel: libraryTabLabel,
        }}
      />
      <FallbackTab.Screen
        name="Settings"
        component={SafeSettings}
        options={{
          tabBarLabel: t('navigation.settings', { defaultValue: 'Settings' }),
          tabBarAccessibilityLabel: t('navigation.settings', {
            defaultValue: 'Settings',
          }),
        }}
      />
    </FallbackTab.Navigator>
  );
}

// Native Liquid Glass tabs are only used on iOS 26+. Older iOS releases
// intentionally use the same custom tab bar as Android.
export function TabsLayout({
  onAddPress,
  rememberActiveTab,
  getLastActiveTab,
}: { onAddPress?: () => void } & TabTrackingProps) {
  const tabs = useNativeIOSTabsActive() ? (
    <NativeTabsLayout
      onAddPress={onAddPress}
      rememberActiveTab={rememberActiveTab}
      getLastActiveTab={getLastActiveTab}
    />
  ) : (
    <FallbackTabsLayout
      onAddPress={onAddPress}
      rememberActiveTab={rememberActiveTab}
      getLastActiveTab={getLastActiveTab}
    />
  );

  return (
    <>
      {tabs}
      <AnnouncementModal />
    </>
  );
}
