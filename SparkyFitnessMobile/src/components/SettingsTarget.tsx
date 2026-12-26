import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  ScrollView,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { NavigationRouteContext } from '@react-navigation/native';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * Jumping to one setting from Settings search: the screen scrolls with
 * `SettingsTargetScrollView`, each searchable setting sits in a
 * `SettingsTarget`, and the route's `settingId` picks which one to show.
 */

/** Room left above the target, enough to clear a translucent native header. */
const TOP_OFFSET = 140;
/** Layout that moves the target within this time is followed. */
const SETTLE_MS = 1200;
const HIGHLIGHT_HOLD_MS = 900;
const HIGHLIGHT_FADE_MS = 700;

interface TargetContextValue {
  settingId: string | undefined;
  /** Scroll to `view`, unless the person has taken over. */
  reveal: (view: ViewInstance) => void;
}

const TargetContext = createContext<TargetContextValue | null>(null);

function useRequestedSettingId(): string | undefined {
  const route = useContext(NavigationRouteContext);
  const params = route?.params as { settingId?: string } | undefined;
  return params?.settingId;
}

export const SettingsTargetScrollView: React.FC<ScrollViewProps> = ({
  children,
  onScrollBeginDrag,
  onContentSizeChange,
  ...props
}) => {
  const settingId = useRequestedSettingId();
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const targetRef = useRef<ViewInstance | null>(null);
  const settledRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollToTarget = useCallback(() => {
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef?.();
    if (!scroll || !content || !targetRef.current || settledRef.current) return;
    targetRef.current.measureLayout(content, (_x: number, y: number) => {
      scroll.scrollTo({
        y: Math.max(0, y - TOP_OFFSET),
        animated: !reducedMotion,
      });
    });
  }, [reducedMotion]);

  const reveal = useCallback(
    (view: ViewInstance) => {
      targetRef.current = view;
      timerRef.current ??= setTimeout(() => {
        settledRef.current = true;
      }, SETTLE_MS);
      scrollToTarget();
    },
    [scrollToTarget]
  );

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  return (
    <TargetContext.Provider value={{ settingId, reveal }}>
      <ScrollView
        ref={scrollRef}
        {...props}
        onScrollBeginDrag={(event) => {
          settledRef.current = true;
          onScrollBeginDrag?.(event);
        }}
        onContentSizeChange={(width, height) => {
          scrollToTarget();
          onContentSizeChange?.(width, height);
        }}
      >
        {children}
      </ScrollView>
    </TargetContext.Provider>
  );
};

interface SettingsTargetProps {
  /** The id Settings search asks for. */
  id: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The child is its own card with a bottom margin the highlight skips. */
  spaced?: boolean;
  /**
   * Ids of settings this control is hiding right now: search shows this one
   * instead, since it is what brings them back. A `false` item is skipped.
   */
  standsInFor?: (string | false)[];
}

export const SettingsTarget: React.FC<SettingsTargetProps> = ({
  id,
  children,
  style,
  spaced = false,
  standsInFor,
}) => {
  const context = useContext(TargetContext);
  const requested = context?.settingId;
  const isTarget =
    !!requested && (requested === id || !!standsInFor?.includes(requested));
  const reveal = context?.reveal;
  const ref = useRef<ViewInstance>(null);
  const [opacity] = useState(() => new Animated.Value(1));
  const [faded, setFaded] = useState(false);

  useEffect(() => {
    if (!isTarget) return;
    // A stand-in can become the target after its layout, when settings load.
    if (ref.current) reveal?.(ref.current);
    const animation = Animated.timing(opacity, {
      toValue: 0,
      delay: HIGHLIGHT_HOLD_MS,
      duration: HIGHLIGHT_FADE_MS,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setFaded(true);
    });
    return () => animation.stop();
  }, [isTarget, opacity, reveal]);

  return (
    <View
      ref={ref}
      style={style}
      collapsable={false}
      testID={`setting-${id}`}
      onLayout={
        isTarget
          ? () => {
              if (ref.current) reveal?.(ref.current);
            }
          : undefined
      }
    >
      {children}
      {isTarget && !faded && (
        <Animated.View
          pointerEvents="none"
          testID="setting-highlight"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: spaced ? 16 : 0,
            left: 0,
            opacity,
          }}
        >
          <View className="flex-1 rounded-xl border-2 border-accent-primary bg-accent-primary/15" />
        </Animated.View>
      )}
    </View>
  );
};

/**
 * A control on a settings screen that Settings search does not list, and why.
 * Draws nothing of its own. Every other control sits in a `SettingsTarget`
 * (`__tests__/settings/settingsSearchCoverage.test.ts` checks it).
 */
export const NotSearchable: React.FC<{
  reason: string;
  children: React.ReactNode;
}> = ({ children }) => <>{children}</>;
