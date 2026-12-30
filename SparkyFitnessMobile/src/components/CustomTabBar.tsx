import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  TouchableOpacity,
  Text,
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
const TAB_PEEK = 32;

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
  const scrollable = available / state.routes.length < 54 * fontScale;
  // Reset the Add slot's fixed width as well when leaving the scrollable layout.
  const slotWidth = `${100 / state.routes.length}%` as const;
  const scroll = useRef<ScrollViewInstance>(null);
  const addIndex = state.routes.findIndex((route) => route.name === 'Add');
  // Show the next tab's leading icon as a scroll cue when there is room.
  const viewport = available - (addIndex < 0 ? 0 : ADD_WIDTH);
  const visible = Math.max(
    1,
    Math.floor((viewport - TAB_PEEK) / (62 * fontScale + 8))
  );
  const labelWidth = Math.max(1, (viewport - TAB_PEEK) / visible);

  // Reveal the selected tab when another screen changes the active route.
  const selectedIndex =
    state.index - (addIndex >= 0 && state.index > addIndex ? 1 : 0);
  useEffect(() => {
    const offset = Math.max(0, selectedIndex - visible + 1) * labelWidth;
    scroll.current?.scrollTo({ x: offset, animated: false });
  }, [selectedIndex, visible, labelWidth, scrollable]);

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
        style={{ width: scrollable ? labelWidth : slotWidth }}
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
          className={`text-xs text-center ${scrollable ? 'max-w-full' : 'w-full'} ${isFocused ? 'font-semibold' : 'font-medium'}`}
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
            testID="scrollable-tabs"
            className="flex-1"
            contentContainerStyle={{ paddingEnd: TAB_PEEK }}
          >
            {buttons.filter((_, index) => index !== addIndex)}
          </ScrollView>
          {buttons[addIndex]}
        </>
      ) : (
        buttons
      )}
    </View>
  );
};

export default CustomTabBar;
