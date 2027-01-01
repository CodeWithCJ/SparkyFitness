/**
 * Vendored from react-native-ui-datepicker
 * Original source: https://github.com/farhoudshapouran/react-native-ui-datepicker
 * License: MIT
 *
 * iOS bug fix: Track user-scroll state to avoid over-scrolling animation when
 * wrapping values (e.g., 59->00 in seconds). When a user scroll triggers onChange,
 * we skip the animated scrollToIndex since the FlatList is already positioned correctly.
 */

import React, { useEffect, useMemo, useRef, useState, memo } from 'react';
import {
  StyleProp,
  TextStyle,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Animated,
  ViewStyle,
  View,
  ViewProps,
  FlatListProps,
  FlatList,
  Platform,
  ScrollView,
} from 'react-native';
import styles from './wheel-picker.style';
import WheelPickerItem from './wheel-picker-item';
import { PickerOption } from './types';

interface Props {
  value: number | string;
  options: PickerOption[];
  onChange: (index: number | string) => void;
  /** True from the start of a drag until the wheel has settled and reported. */
  onMovingChange?: (moving: boolean) => void;
  selectedIndicatorStyle?: StyleProp<ViewStyle>;
  itemTextStyle?: TextStyle;
  itemTextClassName?: string;
  /** Caps how far the system text size grows the rows, whose height is fixed. */
  itemMaxFontSizeMultiplier?: number;
  itemStyle?: ViewStyle;
  selectedIndicatorClassName?: string;
  itemHeight?: number;
  containerStyle?: ViewStyle;
  containerProps?: Omit<ViewProps, 'style'>;
  scaleFunction?: (x: number) => number;
  rotationFunction?: (x: number) => number;
  opacityFunction?: (x: number) => number;
  visibleRest?: number;
  decelerationRate?: 'normal' | 'fast' | number;
  flatListProps?: Omit<
    FlatListProps<PickerOption | null>,
    'data' | 'renderItem'
  >;
}

const WheelPicker: React.FC<Props> = ({
  value,
  options,
  onChange,
  onMovingChange,
  selectedIndicatorStyle = {},
  containerStyle = {},
  itemStyle = {},
  itemTextStyle = {},
  selectedIndicatorClassName = '',
  itemTextClassName = '',
  itemMaxFontSizeMultiplier,
  itemHeight = 40,
  scaleFunction = (x: number) => 1.0 ** x,
  rotationFunction = (x: number) => 1 - Math.pow(1 / 2, x),
  opacityFunction = (x: number) => Math.pow(1 / 3, x),
  visibleRest = 2,
  decelerationRate = 'normal',
  containerProps = {},
  flatListProps = {},
}) => {
  const momentumStarted = useRef(false);
  // Track which index the user just scrolled to so normal echoes skip
  // scrollToIndex, while parent canonicalization (e.g. DST gap) still scrolls.
  const lastUserScrollIndex = useRef<number | null>(null);
  const lastEmittedValueRef = useRef<number | string>(value);

  const selectedIndex = options.findIndex((item) => item.value === value);

  const flatListRef = useRef<FlatList>(null);
  const [scrollY] = useState(new Animated.Value(selectedIndex * itemHeight));

  const containerHeight = (1 + visibleRest * 2) * itemHeight;
  const paddedOptions = useMemo(() => {
    const array: (PickerOption | null)[] = [...options];
    for (let i = 0; i < visibleRest; i++) {
      array.unshift(null);
      array.push(null);
    }
    return array;
  }, [options, visibleRest]);

  const offsets = useMemo(
    () => [...Array(paddedOptions.length)].map((_, i) => i * itemHeight),
    [paddedOptions, itemHeight]
  );

  const currentScrollIndex = useMemo(
    () => Animated.add(Animated.divide(scrollY, itemHeight), visibleRest),
    [visibleRest, scrollY, itemHeight]
  );

  // The slow-drag timer below finishes a scroll later, so it reads the latest
  // props through this ref, not the ones of the render that started it.
  const latest = useRef({ options, selectedIndex, onChange, onMovingChange });
  useEffect(() => {
    latest.current = { options, selectedIndex, onChange, onMovingChange };
  });

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const current = latest.current;
    const offsetY = Math.min(
      itemHeight * (current.options.length - 1),
      Math.max(event.nativeEvent.contentOffset.y, 0)
    );

    let index = Math.floor(offsetY / itemHeight);
    const remainder = offsetY % itemHeight;
    if (remainder > itemHeight / 2) {
      index++;
    }

    const nextValue = current.options[index]?.value ?? 0;
    if (
      index !== current.selectedIndex &&
      nextValue !== lastEmittedValueRef.current
    ) {
      lastEmittedValueRef.current = nextValue;
      lastUserScrollIndex.current = index;
      current.onChange(nextValue);
    }
    current.onMovingChange?.(false);
  };

  const handleMomentumScrollBegin = () => {
    momentumStarted.current = true;
  };

  const handleMomentumScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    momentumStarted.current = false;
    handleScrollEnd(event);
  };

  const scrollEndDragTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const handleScrollEndDrag = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    // Capture the offset value immediately
    const offsetY = event.nativeEvent.contentOffset?.y;

    if (scrollEndDragTimeoutRef.current != null) {
      clearTimeout(scrollEndDragTimeoutRef.current);
    }

    // We'll start a short timer to see if momentum scroll begins
    scrollEndDragTimeoutRef.current = setTimeout(() => {
      scrollEndDragTimeoutRef.current = null;
      // If momentum scroll hasn't started within the timeout,
      // then it was a slow scroll that won't trigger momentum
      if (!momentumStarted.current && offsetY !== undefined) {
        // Create a synthetic event with just the data we need
        const syntheticEvent = {
          nativeEvent: {
            contentOffset: { y: offsetY },
          },
        };
        handleScrollEnd(syntheticEvent as any);
      }
    }, 50);
  };

  // Stale-timer guard: without this a pending timeout from a drag can fire
  // handleScrollEnd/onChange after this WheelPicker instance has unmounted
  // (e.g. DurationWheel remounts on a `key` change when switching tabs).
  useEffect(() => {
    return () => {
      if (scrollEndDragTimeoutRef.current != null) {
        clearTimeout(scrollEndDragTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (selectedIndex < 0 || selectedIndex >= options.length) {
      throw new Error(
        `Selected index ${selectedIndex} is out of bounds [0, ${
          options.length - 1
        }]`
      );
    }
  }, [selectedIndex, options]);

  useEffect(() => {
    // Keep the dedupe ref aligned with controlled updates from outside.
    lastEmittedValueRef.current = value;
  }, [value]);

  /**
   * If selectedIndex is changed from outside (not via onChange) we need to scroll to the specified index.
   * This ensures that what the user sees as selected in the picker always corresponds to the value state.
   *
   * User-scroll fix: when onChange came from this picker's own scroll gesture, the FlatList is already
   * on the correct row. Forcing scrollToIndex can cause rollover artifacts (iOS overscroll, Android flash),
   * especially when parent state canonicalizes values (e.g., looped seconds wheel).
   */
  useEffect(() => {
    const userScrollIndex = lastUserScrollIndex.current;
    lastUserScrollIndex.current = null;
    if (userScrollIndex !== null && userScrollIndex === selectedIndex) {
      return;
    }

    const shouldAnimate = Platform.OS === 'ios';
    flatListRef.current?.scrollToIndex({
      index: selectedIndex,
      animated: shouldAnimate,
    });
  }, [selectedIndex, itemHeight]);

  return (
    <View
      style={[styles.container, { height: containerHeight }, containerStyle]}
      {...containerProps}
    >
      <View
        style={[
          styles.selectedIndicator,
          selectedIndicatorStyle,
          {
            transform: [{ translateY: -itemHeight / 2 }],
            height: itemHeight,
          },
        ]}
        className={selectedIndicatorClassName}
      />
      {/*
        The wheel is its own vertical scroll region even when the sheet or
        screen around it scrolls. Reset React Native's plain-ScrollView context
        so the list is not treated as a page list nested in that ScrollView
        (VirtualizedLists warning in development; Modal resets it the same way).
      */}
      <ScrollView.Context.Provider value={null}>
        <Animated.FlatList
          {...flatListProps}
          ref={flatListRef}
          nestedScrollEnabled
          removeClippedSubviews
          windowSize={7}
          initialNumToRender={Math.max(8, visibleRest * 4)}
          maxToRenderPerBatch={12}
          updateCellsBatchingPeriod={16}
          style={styles.scrollView}
          showsVerticalScrollIndicator={false}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver: true }
          )}
          onScrollBeginDrag={() => {
            // The last drag's pending end check must not fire, and report the
            // wheel as stopped, while this drag is still under a finger.
            if (scrollEndDragTimeoutRef.current != null) {
              clearTimeout(scrollEndDragTimeoutRef.current);
              scrollEndDragTimeoutRef.current = null;
            }
            onMovingChange?.(true);
          }}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollBegin={handleMomentumScrollBegin}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          snapToOffsets={offsets}
          decelerationRate={decelerationRate}
          initialScrollIndex={selectedIndex}
          getItemLayout={(_, index) => ({
            length: itemHeight,
            offset: itemHeight * index,
            index,
          })}
          data={paddedOptions}
          keyExtractor={(item, index) =>
            item ? `${item.value}-${item.text}-${index}` : `null-${index}`
          }
          renderItem={({ item: option, index }) => (
            <WheelPickerItem
              key={`option-${index}`}
              index={index}
              option={option}
              style={itemStyle}
              textStyle={itemTextStyle}
              textClassName={itemTextClassName}
              maxFontSizeMultiplier={itemMaxFontSizeMultiplier}
              height={itemHeight}
              currentScrollIndex={currentScrollIndex}
              scaleFunction={scaleFunction}
              rotationFunction={rotationFunction}
              opacityFunction={opacityFunction}
              visibleRest={visibleRest}
            />
          )}
        />
      </ScrollView.Context.Provider>
    </View>
  );
};

export default memo(WheelPicker);
