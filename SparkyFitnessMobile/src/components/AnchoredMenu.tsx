import React, { useEffect, useRef } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StatusBar,
  View,
  Text,
  useWindowDimensions,
  ScrollView,
} from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useTranslation } from 'react-i18next';
import Icon, { IconName } from './Icon';

export type AnchorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type AnchoredMenuItem = {
  key: string;
  label: string;
  icon?: IconName;
  /** Renders a trailing checkmark; use for single-choice option rows. */
  selected?: boolean;
  /** Renders as a non-interactive uppercase group label above option rows. */
  isGroupLabel?: boolean;
  onPress?: () => void;
};

/**
 * Measure a menu trigger for use as an AnchoredMenu anchor. Under Fabric,
 * `measureInWindow` invokes its callback synchronously; under Jest it never
 * fires, so fall back to a zero rect — the menu still opens and behaves, only
 * its position is meaningless (which tests don't assert).
 */
export function measureAnchoredMenuTrigger(
  node: {
    measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void
    ) => void;
  } | null,
  onAnchor: (anchor: AnchorRect) => void
): void {
  let fired = false;
  node?.measureInWindow((x, y, width, height) => {
    fired = true;
    onAnchor({ x, y, width, height });
  });
  if (!fired) onAnchor({ x: 0, y: 0, width: 0, height: 0 });
}

type Props = {
  visible: boolean;
  anchor: AnchorRect | null;
  items: AnchoredMenuItem[];
  onClose: () => void;
  minWidth?: number;
};

type MenuPlacement =
  { anchorsLeft: true; left: number } | { anchorsLeft: false; right: number };

/**
 * Horizontal placement of a menu hung from its trigger, kept inside the usable
 * width (the window minus the side insets and an 8 pt margin). The nearer half
 * of the usable width picks the side, but only when a menu of `minWidth` fits
 * that way; otherwise it hangs from the other edge, so a vertical bar taking one
 * edge cannot push the menu under it or off the other side.
 */
export function getAnchoredMenuPlacement({
  anchor,
  screenWidth,
  insets,
  minWidth,
}: {
  anchor: { x: number; width: number };
  screenWidth: number;
  insets: { left: number; right: number };
  minWidth: number;
}): MenuPlacement {
  // Judge the half from the usable width: a vertical bar takes one edge.
  const usableCenter = (insets.left + screenWidth - insets.right) / 2;
  const usableLeft = 8 + insets.left;
  const usableRight = screenWidth - 8 - insets.right;
  const anchorRight = anchor.x + anchor.width;
  // Where the menu's edge lands when it hangs from the trigger's left or right
  // edge, kept inside the usable area.
  const leftEdge = Math.max(usableLeft, anchor.x);
  const rightEdge = Math.min(usableRight, anchorRight);
  const fitsFromLeft = leftEdge + minWidth <= usableRight;
  const fitsFromRight = rightEdge - minWidth >= usableLeft;
  const prefersLeft = anchor.x + anchor.width / 2 < usableCenter;
  const anchorsLeft = prefersLeft
    ? fitsFromLeft || !fitsFromRight
    : !fitsFromRight && fitsFromLeft;
  if (anchorsLeft) {
    return {
      anchorsLeft: true,
      left: Math.min(leftEdge, Math.max(usableLeft, usableRight - minWidth)),
    };
  }
  return {
    anchorsLeft: false,
    right:
      screenWidth -
      Math.max(rightEdge, Math.min(usableRight, usableLeft + minWidth)),
  };
}

// A lightweight popover-style menu anchored under a trigger, so the options
// appear right where the user tapped (rather than a bottom sheet far away).
const AnchoredMenu: React.FC<Props> = ({
  visible,
  anchor,
  items,
  onClose,
  minWidth = 200,
}) => {
  const { t } = useTranslation();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  // The anchor was measured when the menu opened. After a rotation or any other
  // size change it no longer points at its trigger, so the menu closes.
  const openedSize = useRef<string | null>(null);
  useEffect(() => {
    if (!visible) {
      openedSize.current = null;
      return;
    }
    const size = `${screenWidth}x${screenHeight}`;
    if (openedSize.current === null) openedSize.current = size;
    else if (openedSize.current !== size) onClose();
  }, [visible, screenWidth, screenHeight, onClose]);
  const insets = useSafeAreaInsets();
  const accentColor = String(useCSSVariable('--color-accent-primary'));
  const textPrimary = String(useCSSVariable('--color-text-primary'));
  const textMuted = String(useCSSVariable('--color-text-muted'));

  if (!visible || !anchor) return null;

  // Drop the menu just below the trigger and align its edge to the trigger's,
  // picking left- vs right-anchoring by which half of the screen the trigger is
  // in so the menu never runs off-screen.
  //
  // The anchor is measured in the app's content window, which (under Android
  // edge-to-edge) sits below the status bar, while this Modal overlay renders in
  // screen-absolute space. Add the status-bar height back so the menu lands
  // under the trigger instead of riding up and clipping it. iOS reports no
  // StatusBar.currentHeight, so it stays 0 there (already correct).
  const statusBarOffset =
    Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0;
  const top = anchor.y + anchor.height + 6 + statusBarOffset;
  const maxMenuHeight = Math.max(120, screenHeight - top - insets.bottom - 12);
  const placement = getAnchoredMenuPlacement({
    anchor,
    screenWidth,
    insets,
    minWidth,
  });
  const isLeftHalf = placement.anchorsLeft;
  // The menu takes the width of its longest label, up to the screen edge
  // on its open side, so a long label stays on one line and no row is cut.
  const menuStyle =
    'left' in placement
      ? {
          top,
          left: placement.left,
          minWidth,
          maxWidth: screenWidth - placement.left - insets.right - 8,
        }
      : {
          top,
          right: placement.right,
          minWidth,
          maxWidth: screenWidth - placement.right - insets.left - 8,
        };

  return (
    <Modal
      supportedOrientations={['portrait', 'landscape']}
      visible={visible}
      transparent
      // No transition: a fade-out leaves the Modal mid-dismiss for ~300ms, and
      // iOS swallows a present that lands in that window — the cause of the
      // "tap opens, tap closes, next tap does nothing" every-other-tap bug (and
      // it also breaks handing off from this menu straight into another modal).
      animationType="none"
      onRequestClose={onClose}
    >
      <Pressable
        className="flex-1"
        onPress={onClose}
        accessibilityLabel={t('common.dismissMenu', {
          defaultValue: 'Dismiss menu',
        })}
      >
        {/* Entrance-only animation: dismissal must stay instant (see the
            animationType note above), so only the content animates in. */}
        <Animated.View
          entering={FadeIn.duration(120)}
          className="absolute"
          style={menuStyle}
        >
          <Animated.View
            entering={ZoomIn.duration(160).withInitialValues({
              transform: [{ scale: 0.95 }],
            })}
            className="bg-surface rounded-xl border border-border-subtle shadow-lg py-1"
            style={{ transformOrigin: isLeftHalf ? 'top left' : 'top right' }}
          >
            {/* A long menu scrolls instead of running off a short window. */}
            <ScrollView
              style={{ maxHeight: maxMenuHeight }}
              bounces={false}
              keyboardShouldPersistTaps="handled"
            >
              {items.map((item, index) =>
                item.isGroupLabel ? (
                  <View
                    key={item.key}
                    className={`px-4 pt-2.5 pb-1 ${
                      index > 0 ? 'border-t border-border-subtle' : ''
                    }`}
                  >
                    <Text
                      className="text-xs font-bold uppercase tracking-wider"
                      style={{ color: textMuted }}
                    >
                      {item.label}
                    </Text>
                  </View>
                ) : (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      onClose();
                      item.onPress?.();
                    }}
                    className={`flex-row items-center gap-3 px-4 py-3 ${
                      index > 0 && !items[index - 1]?.isGroupLabel
                        ? 'border-t border-border-subtle'
                        : ''
                    }`}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={
                      item.selected !== undefined
                        ? { selected: item.selected }
                        : undefined
                    }
                  >
                    {item.icon ? (
                      <Icon name={item.icon} size={20} color={accentColor} />
                    ) : null}
                    {/* grow + shrink, not flex-1: flex-1's zero basis
                        sized the menu to minWidth and wrapped long labels. */}
                    <Text
                      className="text-base font-medium grow shrink"
                      style={{ color: textPrimary }}
                    >
                      {item.label}
                    </Text>
                    {item.selected ? (
                      <Icon name="checkmark" size={18} color={accentColor} />
                    ) : null}
                  </Pressable>
                )
              )}
            </ScrollView>
          </Animated.View>
        </Animated.View>
      </Pressable>
    </Modal>
  );
};

export default AnchoredMenu;
