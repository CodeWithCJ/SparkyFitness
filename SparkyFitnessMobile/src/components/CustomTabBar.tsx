import React from 'react';
import {
  View,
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
  const [chrome, chromeBorder, tabActive, tabInactive, accentPrimary] =
    useCSSVariable([
      '--color-chrome',
      '--color-chrome-border',
      '--color-tab-active',
      '--color-tab-inactive',
      '--color-accent-primary',
    ]) as [string, string, string, string, string];

  return (
    <View
      className="flex-row items-end overflow-visible"
      style={{
        backgroundColor: chrome,
        borderTopColor: chromeBorder,
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingBottom: Math.max(insets.bottom, 4),
      }}
    >
      {state.routes.map((route, index) => {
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
              className="flex-1 items-center justify-end pb-1"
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
                className="w-14 h-14 rounded-full items-center justify-center -mt-5"
                style={{
                  backgroundColor: accentPrimary,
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
            className="flex-1 items-center justify-center pt-2 pb-1 gap-0.5"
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
              className={`text-xs ${isFocused ? 'font-semibold' : 'font-medium'}`}
              style={{ color: tintColor }}
              numberOfLines={1}
            >
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

export default CustomTabBar;
