import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import Icon, { type IconName } from './Icon';
import { ADD_MENU_ITEM_TINTS } from '../constants/addMenuItems';

export type AddMenuTint =
  (typeof ADD_MENU_ITEM_TINTS)[keyof typeof ADD_MENU_ITEM_TINTS];

/** The theme colour behind each tint, for the + sheet and its settings. */
export function useAddMenuTintColors(): Record<AddMenuTint, string> {
  const [accent, green, violet, red, amber, sky, pink] = useCSSVariable([
    '--color-accent-primary',
    '--color-cat-green',
    '--color-cat-violet',
    '--color-icon-danger',
    '--color-icon-warning',
    '--color-macro-fat',
    '--color-cat-pink',
  ]) as string[];
  return { accent, green, violet, red, amber, sky, pink };
}

/** How a sync item is doing (#3621): a spinner while it runs, then a badge. */
export type AddMenuTileStatus = 'running' | 'ok' | 'partial' | 'failed';

/**
 * A small round badge: a check for a sync that worked, a warning for one that
 * finished with a problem (partial and failed alike). The ring is the colour of
 * what sits behind it, like an app-icon badge.
 */
export const AddMenuStatusBadge: React.FC<{
  status: 'ok' | 'partial' | 'failed';
  ringColor: string;
  /** The outer size: a 14 pt disc inside a 2 pt ring. */
  size?: number;
}> = ({ status, ringColor, size = 18 }) => {
  const { green } = useAddMenuTintColors();
  const [bgWarning, textWarning, textInverse] = useCSSVariable([
    '--color-bg-warning',
    '--color-text-warning',
    '--color-text-inverse',
  ]) as string[];
  const backgroundColor = status === 'ok' ? green : bgWarning;
  const glyphColor = status === 'ok' ? textInverse : textWarning;
  return (
    <View
      testID={`add-menu-status-${status}`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor,
        borderWidth: 2,
        borderColor: ringColor,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon
        name={status === 'ok' ? 'checkmark' : 'warning'}
        size={size - 8}
        color={glyphColor}
      />
    </View>
  );
};

/** An icon on a softly tinted rounded square. */
const AddMenuIconTile: React.FC<{
  icon: IconName;
  color: string;
  size: 'card' | 'row';
  /** A sync item's state; `ringColor` is the colour behind the tile. */
  status?: AddMenuTileStatus;
  ringColor?: string;
}> = ({ icon, color, size, status, ringColor }) => {
  const box = size === 'card' ? 52 : 40;
  const iconSize = size === 'card' ? 26 : 20;
  const [surfaceBg] = useCSSVariable(['--color-surface']) as string[];
  return (
    <View style={{ width: box, height: box }}>
      <View
        style={{
          width: box,
          height: box,
          borderRadius: size === 'card' ? 18 : 12,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: color, opacity: 0.14 },
          ]}
        />
        {status === 'running' ? (
          // The spinner takes the icon's footprint, so the layout holds still.
          <View
            style={{ width: iconSize, height: iconSize }}
            className="items-center justify-center"
          >
            <ActivityIndicator
              testID="add-menu-status-running"
              size="small"
              color={color}
            />
          </View>
        ) : (
          <Icon name={icon} size={iconSize} color={color} />
        )}
      </View>
      {status && status !== 'running' ? (
        <View style={{ position: 'absolute', right: -4, bottom: -4 }}>
          <AddMenuStatusBadge
            status={status}
            ringColor={ringColor ?? surfaceBg}
          />
        </View>
      ) : null}
    </View>
  );
};

export default AddMenuIconTile;
