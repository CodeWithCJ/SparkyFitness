import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  TouchableOpacity,
  Text,
  I18nManager,
  Platform,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useTranslation } from 'react-i18next';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import Icon, { type IconName } from './Icon';

export const TAB_BAR_HEIGHT = 56;
const ADD_WIDTH = 64;
const SINGLE_TAB_PEEK = 32;

const TAB_ICONS: Record<string, IconName> = {
  Dashboard: 'tab-dashboard',
  Diary: 'book',
  Library: 'tab-library',
  Settings: 'settings',
};

type CustomTabBarProps = BottomTabBarProps & {
  /** Icons that replace the usual ones by route name (the Library route shows
   * the Recipes tab while that feature is on). */
  iconOverrides?: Partial<Record<string, IconName>>;
};

const CustomTabBar: React.FC<CustomTabBarProps> = ({
  state,
  descriptors,
  navigation,
  iconOverrides,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [chrome, chromeBorder, tabActive, tabInactive, accentFill] =
    useCSSVariable([
      '--color-chrome',
      '--color-chrome-border',
      '--color-tab-active',
      '--color-tab-inactive',
      '--color-accent-fill',
    ]) as [string, string, string, string, string];

  const { width, fontScale } = useWindowDimensions();
  const [barWidth, setBarWidth] = useState(0);
  // HorizontalInsetsFrame already excludes the side insets from the measured bar.
  const available = barWidth || width - insets.left - insets.right;
  const perTab = available / state.routes.length;
  const scrollable = perTab < 54 * fontScale;
  // Reset the Add slot's fixed width as well when leaving the scrollable layout.
  const slotWidth = `${100 / state.routes.length}%` as const;
  const scroll = useRef<ScrollViewInstance>(null);
  const addIndex = state.routes.findIndex((route) => route.name === 'Add');
  const preferredWidth = 62 * fontScale + 8;
  // Let neighboring labels share space without shifting the Add button.
  const shareSpace = !scrollable && addIndex >= 0 && perTab < preferredWidth;
  const viewport = available - (addIndex < 0 ? 0 : ADD_WIDTH);
  // A stacked tab needs half a slot to reach its centered icon.
  const peekFraction = 0.5;
  const visible = Math.max(
    1,
    Math.floor(viewport / preferredWidth - peekFraction)
  );
  const labelWidth = Math.max(
    1,
    visible > 1
      ? viewport / (visible + peekFraction)
      : viewport - SINGLE_TAB_PEEK
  );
  const tabPeek = visible > 1 ? labelWidth * peekFraction : SINGLE_TAB_PEEK;

  // Reveal the selected tab when another screen changes the active route.
  const selectedIndex =
    state.index - (addIndex >= 0 && state.index > addIndex ? 1 : 0);
  const destinationCount = state.routes.length - (addIndex < 0 ? 0 : 1);
  const lastStart = Math.max(0, destinationCount - visible);
  const firstVisible = useRef(0);
  // Android can clamp scrollTo against the old width before layout completes.
  // A remounted strip needs its first measurement even at the same width.
  const [contentWidth, setContentWidth] = useState(0);
  if (!scrollable && contentWidth !== 0) setContentWidth(0);
  useEffect(() => {
    // Preserve a manual swipe when the destination is already fully visible.
    const first = Math.min(firstVisible.current, lastStart);
    const start =
      selectedIndex >= first && selectedIndex < first + visible
        ? first
        : Math.max(0, selectedIndex - visible + 1);
    firstVisible.current = start;
    // Horizontal ScrollView offsets are measured from the left on both platforms.
    const x = I18nManager.isRTL ? lastStart - start : start;
    scroll.current?.scrollTo({ x: x * labelWidth, animated: false });
  }, [selectedIndex, visible, labelWidth, scrollable, lastStart, contentWidth]);

  const buttons = state.routes.map((route, index) => {
    const { options } = descriptors[route.key];
    const isFocused = state.index === index;
    const isAddButton = route.name === 'Add';

    const onPress = () => {
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });

      if (isAddButton) {
        return;
      }

      if (!event.defaultPrevented && !isFocused) {
        navigation.navigate(route.name, route.params);
      }
    };

    const onLongPress = () => {
      navigation.emit({
        type: 'tabLongPress',
        target: route.key,
      });
    };

    if (isAddButton) {
      return (
        <View
          key={route.key}
          className={
            scrollable
              ? 'items-center justify-center py-1'
              : 'items-center justify-end pb-1'
          }
          style={{ width: scrollable ? ADD_WIDTH : slotWidth }}
        >
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={
              options.tabBarAccessibilityLabel ??
              t('navigation.add', { defaultValue: 'Add' })
            }
            onPress={onPress}
            onLongPress={onLongPress}
            activeOpacity={0.8}
            className={`w-14 h-14 rounded-full items-center justify-center ${scrollable ? '' : '-mt-5'}`}
            style={{
              backgroundColor: accentFill,
              ...Platform.select({
                ios: {
                  shadowColor: '#000',
                  shadowOffset: { width: 2, height: 4 },
                  shadowOpacity: 0.25,
                  shadowRadius: 6,
                },
                android: {
                  elevation: 4,
                },
              }),
            }}
          >
            <Icon name="add" size={28} color="#FFFFFF" weight="bold" />
          </TouchableOpacity>
        </View>
      );
    }

    const label =
      typeof options.tabBarLabel === 'string'
        ? options.tabBarLabel
        : (options.title ?? route.name);
    const iconName = iconOverrides?.[route.name] ?? TAB_ICONS[route.name];
    const tintColor = isFocused ? tabActive : tabInactive;

    return (
      <TouchableOpacity
        key={route.key}
        accessibilityRole="button"
        accessibilityState={isFocused ? { selected: true } : undefined}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
        onPress={onPress}
        onLongPress={onLongPress}
        className={
          scrollable
            ? visible > 1
              ? 'min-h-14 items-center justify-center gap-0.5 px-1 py-1'
              : 'flex-row flex-wrap min-h-14 items-center content-center gap-x-2 gap-y-0.5 px-1 py-1'
            : 'items-center justify-center px-0.5 pt-2 pb-1 gap-0.5'
        }
        style={
          shareSpace
            ? { flexGrow: 1, flexShrink: 1, minWidth: 48 }
            : { width: scrollable ? labelWidth : slotWidth }
        }
      >
        {iconName && (
          <Icon
            name={iconName}
            size={24}
            color={tintColor}
            weight={isFocused ? 'bold' : 'regular'}
          />
        )}
        <Text
          className={`text-xs text-center max-w-full ${isFocused ? 'font-semibold' : 'font-medium'}`}
          style={{ color: tintColor }}
        >
          {label}
        </Text>
      </TouchableOpacity>
    );
  });

  return (
    <View
      testID="custom-tab-bar"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
      className="flex-row items-stretch overflow-visible"
      style={{
        backgroundColor: chrome,
        borderTopColor: chromeBorder,
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingBottom: Math.max(insets.bottom, 4),
      }}
    >
      {scrollable ? (
        <>
          <ScrollView
            ref={scroll}
            horizontal
            persistentScrollbar
            disableIntervalMomentum
            snapToInterval={labelWidth}
            onContentSizeChange={
              Platform.OS === 'android' ? setContentWidth : undefined
            }
            onScroll={({ nativeEvent }) => {
              const x = Math.round(nativeEvent.contentOffset.x / labelWidth);
              firstVisible.current = Math.max(
                0,
                I18nManager.isRTL ? lastStart - x : x
              );
            }}
            testID="scrollable-tabs"
            className="flex-1"
            contentContainerStyle={{ paddingEnd: tabPeek }}
          >
            {buttons.filter((_, index) => index !== addIndex)}
          </ScrollView>
          {buttons[addIndex]}
        </>
      ) : shareSpace ? (
        <>
          <View className="flex-1 flex-row">{buttons.slice(0, addIndex)}</View>
          {buttons[addIndex]}
          <View className="flex-1 flex-row">{buttons.slice(addIndex + 1)}</View>
        </>
      ) : (
        buttons
      )}
    </View>
  );
};

export default CustomTabBar;
