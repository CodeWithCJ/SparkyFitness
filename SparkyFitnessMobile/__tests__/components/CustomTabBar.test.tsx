import React from 'react';
import {
  Dimensions,
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import CustomTabBar from '../../src/components/CustomTabBar';

describe('CustomTabBar', () => {
  const insets = { top: 0, bottom: 0, left: 0, right: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };

  const createProps = (): BottomTabBarProps => {
    const routes = [
      { key: 'Dashboard-key', name: 'Dashboard' as const, params: undefined },
      { key: 'Diary-key', name: 'Diary' as const, params: undefined },
      { key: 'Add-key', name: 'Add' as const, params: undefined },
      { key: 'Library-key', name: 'Library' as const, params: undefined },
      { key: 'Settings-key', name: 'Settings' as const, params: undefined },
    ];

    const emit = jest.fn(({ target }: { target: string }) => ({
      defaultPrevented: target === 'Add-key',
    }));

    return {
      state: {
        stale: false,
        type: 'tab',
        key: 'tab-state',
        index: 0,
        routeNames: routes.map((route) => route.name),
        history: [],
        preloadedRouteKeys: [],
        routes,
      },
      descriptors: Object.fromEntries(
        routes.map((route) => [
          route.key,
          {
            navigation: {} as never,
            route,
            options:
              route.name === 'Add'
                ? { tabBarAccessibilityLabel: 'Add' }
                : { title: route.name },
            render: jest.fn(),
          },
        ])
      ) as BottomTabBarProps['descriptors'],
      navigation: {
        emit,
        navigate: jest.fn(),
      } as unknown as BottomTabBarProps['navigation'],
      insets,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [320, 1],
    [360, 1],
    [320, 1.12],
    [360, 1.15],
    [768, 1.15],
    [1024, 3.571],
  ])(
    'lets all four labels wrap at width %i and text scale %f',
    (width, fontScale) => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 844,
        scale: 3,
        fontScale,
      });
      const props = createProps();
      props.descriptors['Dashboard-key'].options.tabBarLabel =
        'Tableau de bord';
      props.descriptors['Settings-key'].options.tabBarLabel = 'Einstellungen';
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{ insets, frame: { ...frame, width } }}
        >
          <CustomTabBar {...props} />
        </SafeAreaProvider>
      );

      expect(screen.queryByTestId('scrollable-tabs')).toBeNull();
      for (const label of [
        'Tableau de bord',
        'Diary',
        'Library',
        'Einstellungen',
      ]) {
        const text = screen.getByText(label);
        expect(text.props.numberOfLines).toBeUndefined();
        expect(text.props.adjustsFontSizeToFit).not.toBe(true);
        expect(text.props.allowFontScaling).not.toBe(false);
        expect(text.props.maxFontSizeMultiplier).toBeUndefined();
        expect(screen.getByRole('button', { name: label })).toBeOnTheScreen();
      }
    }
  );

  it.each([
    [320, 1],
    [320, 1.12],
    [360, 1.12],
  ])(
    'shares space between short and long labels on each side of Add at %i / %f',
    (width, fontScale) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ ...frame, width, scale: 3, fontScale });
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{ insets, frame: { ...frame, width } }}
        >
          <CustomTabBar {...createProps()} />
        </SafeAreaProvider>
      );
      const [left, center, right] = screen
        .getByTestId('custom-tab-bar')
        .children.filter((child) => typeof child !== 'string');
      expect(
        within(center).getByRole('button', { name: 'Add' })
      ).toBeOnTheScreen();
      for (const [side, labels] of [
        [left, ['Dashboard', 'Diary']],
        [right, ['Library', 'Settings']],
      ] as const) {
        for (const name of labels) {
          expect(within(side).getByRole('button', { name })).toHaveStyle({
            flexGrow: 1,
            flexShrink: 1,
            minWidth: 48,
          });
        }
      }
    }
  );

  it.each([
    [320, 3.2, 0],
    [320, 3.571, 0],
    [360, 1.9, 0],
    [768, 3.571, 0],
    [360, 3.571, 0],
    [680, 3.571, 40],
  ])(
    'keeps Add fixed and all labels present in the scrollable bar at %i / %f with %i side insets',
    (width, fontScale, sideInset) => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 844,
        scale: 3,
        fontScale,
      });
      const props = createProps();
      props.descriptors['Dashboard-key'].options.tabBarLabel =
        'Панель управления';
      props.descriptors['Library-key'].options.tabBarLabel = 'دستورهای آشپزی';
      const bar = (index: number): React.ReactElement => (
        <SafeAreaProvider
          initialMetrics={{
            insets: {
              ...insets,
              bottom: 34,
              left: sideInset,
              right: sideInset,
            },
            frame: { ...frame, width },
          }}
        >
          <CustomTabBar {...props} state={{ ...props.state, index }} />
        </SafeAreaProvider>
      );
      const screen = render(bar(0));
      expect(screen.getAllByRole('button')).toHaveLength(5);
      expect(
        screen.getByText('Панель управления').props.numberOfLines
      ).toBeUndefined();
      expect(screen.getByText('دستورهای آشپزی')).toBeOnTheScreen();
      const labels = within(screen.getByTestId('scrollable-tabs'));
      expect(labels.getAllByRole('button')).toHaveLength(4);
      expect(labels.queryByRole('button', { name: 'Add' })).toBeNull();
      fireEvent.press(screen.getByRole('button', { name: 'دستورهای آشپزی' }));
      expect(props.navigation.navigate).toHaveBeenCalledWith(
        'Library',
        undefined
      );

      screen.rerender(bar(3));
      expect(
        screen.getByRole('button', { name: 'دستورهای آشپزی', selected: true })
      ).toBeOnTheScreen();
      expect(
        screen.getByText('دستورهای آشپزی').props.allowFontScaling
      ).not.toBe(false);
      expect(screen.getByText('Панель управления')).toBeOnTheScreen();
      expect(
        screen.getByRole('button', { name: 'Панель управления' })
      ).toBeOnTheScreen();
      fireEvent.press(screen.getByRole('button', { name: 'Add' }));
      expect(props.navigation.emit).toHaveBeenCalledWith({
        type: 'tabPress',
        target: 'Add-key',
        canPreventDefault: true,
      });
      expect(props.navigation.navigate).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    [360, 1.75],
    [390, 1.9],
    [768, 3.571],
  ])(
    'shows part of the next centered icon with two full tabs at %i / %f',
    (width, fontScale) => {
      jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ ...frame, width, scale: 3, fontScale });
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{ insets, frame: { ...frame, width } }}
        >
          <CustomTabBar {...createProps()} />
        </SafeAreaProvider>
      );
      const tabs = screen.getByTestId('scrollable-tabs');
      const slotWidth = tabs.props.snapToInterval;
      const peek = width - 64 - 2 * slotWidth;
      expect(slotWidth).toBeGreaterThanOrEqual(62 * fontScale + 8);
      expect(peek).toBeCloseTo(slotWidth / 2);
      expect(tabs.props.contentContainerStyle.paddingEnd).toBeCloseTo(peek);
      for (const name of ['Dashboard', 'Diary', 'Library', 'Settings']) {
        expect(screen.getByRole('button', { name })).toHaveStyle({
          width: slotWidth,
        });
      }
    }
  );

  it.each([
    ['android', false, 0, 236.8],
    ['android', true, 236.8, 0],
    ['ios', false, 0, 236.8],
    ['ios', true, 236.8, 0],
  ] as const)(
    'reveals the selected tab on %s (RTL: %s), even on the same page',
    (os, rtl, first, last) => {
      jest.replaceProperty(Platform, 'OS', os);
      jest.replaceProperty(I18nManager, 'isRTL', rtl);
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width: 360,
        height: 844,
        scale: 3,
        fontScale: 1.75,
      });
      const scrollTo = jest
        .spyOn(ScrollView.prototype, 'scrollTo')
        .mockImplementation(() => {});
      const props = createProps();
      const bar = (index: number) => (
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <CustomTabBar {...props} state={{ ...props.state, index }} />
        </SafeAreaProvider>
      );
      const screen = render(bar(0));
      const tabs = screen.getByTestId('scrollable-tabs');
      expect(tabs.props.snapToInterval * 2).toBeLessThanOrEqual(360 - 64);
      expect(scrollTo).toHaveBeenLastCalledWith({ x: first, animated: false });
      fireEvent.scroll(tabs, {
        nativeEvent: { contentOffset: { x: last, y: 0 } },
      });
      scrollTo.mockClear();
      screen.rerender(bar(1));
      expect(scrollTo).toHaveBeenLastCalledWith({ x: first, animated: false });
      screen.rerender(bar(3));
      expect(scrollTo).toHaveBeenLastCalledWith({ x: 118.4, animated: false });
      screen.rerender(bar(4));
      expect(scrollTo).toHaveBeenLastCalledWith({ x: last, animated: false });
      // Choosing a visible neighbor after a swipe should not shift the strip.
      screen.rerender(bar(0));
      fireEvent.scroll(tabs, {
        nativeEvent: { contentOffset: { x: last, y: 0 } },
      });
      screen.rerender(bar(3));
      expect(scrollTo).toHaveBeenLastCalledWith({ x: last, animated: false });
      fireEvent(screen.getByTestId('custom-tab-bar'), 'layout', {
        nativeEvent: { layout: { width: 320 } },
      });
      expect(scrollTo).toHaveBeenLastCalledWith({
        x: rtl ? 224 : 448,
        animated: false,
      });
    }
  );

  it.each([
    [false, 276.8, 672],
    [true, 395.2, 0],
  ] as const)(
    'keeps Settings visible after Android lays out a wider strip (RTL: %s)',
    (rtl, staleOffset, expectedOffset) => {
      jest.replaceProperty(Platform, 'OS', 'android');
      jest.replaceProperty(I18nManager, 'isRTL', rtl);
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        ...frame,
        width: 360,
        scale: 3,
        fontScale: 1.75,
      });
      const scrollTo = jest
        .spyOn(ScrollView.prototype, 'scrollTo')
        .mockImplementation(() => {});
      const props = createProps();
      const screen = render(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <CustomTabBar {...props} state={{ ...props.state, index: 4 }} />
        </SafeAreaProvider>
      );
      const tabs = screen.getByTestId('scrollable-tabs');
      fireEvent(tabs, 'contentSizeChange', 532.8, 64);
      fireEvent(screen.getByTestId('custom-tab-bar'), 'layout', {
        nativeEvent: { layout: { width: 320 } },
      });
      // Android can clamp to the old content or preserve the RTL end offset.
      fireEvent.scroll(tabs, {
        nativeEvent: { contentOffset: { x: staleOffset, y: 0 } },
      });
      scrollTo.mockClear();
      fireEvent(tabs, 'contentSizeChange', 928, 64);
      expect(scrollTo).toHaveBeenLastCalledWith({
        x: expectedOffset,
        animated: false,
      });
      scrollTo.mockClear();
      fireEvent(tabs, 'contentSizeChange', 928, 80);
      expect(scrollTo).not.toHaveBeenCalled();

      // Going through a fixed layout mounts a new strip at the same width.
      const bar = screen.getByTestId('custom-tab-bar');
      fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 600 } } });
      expect(screen.queryByTestId('scrollable-tabs')).toBeNull();
      fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 320 } } });
      scrollTo.mockClear();
      fireEvent(
        screen.getByTestId('scrollable-tabs'),
        'contentSizeChange',
        928,
        64
      );
      expect(scrollTo).toHaveBeenLastCalledWith({
        x: expectedOffset,
        animated: false,
      });
    }
  );

  it('uses the rendered width after resizing a large-text tablet window', () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 1024, height: 844, scale: 2, fontScale: 2 });
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <CustomTabBar {...createProps()} />
      </SafeAreaProvider>
    );
    const bar = screen.getByTestId('custom-tab-bar');
    expect(screen.queryByTestId('scrollable-tabs')).toBeNull();
    fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 360 } } });
    expect(screen.getByTestId('scrollable-tabs')).toBeOnTheScreen();
    const scroller = screen.getByTestId('scrollable-tabs');
    expect(scroller.props.persistentScrollbar).toBe(true);
    expect(scroller.props.disableIntervalMomentum).toBe(true);
    expect(scroller.props.contentContainerStyle).toEqual({ paddingEnd: 32 });
    const tab = screen.getByRole('button', { name: 'Dashboard' });
    expect(StyleSheet.flatten(tab.props.style).width).toBeLessThan(360 - 64);
    expect(screen.getByText('Dashboard').props.className).toContain(
      'max-w-full'
    );
    fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 1024 } } });
    expect(screen.queryByTestId('scrollable-tabs')).toBeNull();
    for (const button of ['Dashboard', 'Diary', 'Library', 'Settings']) {
      expect(screen.getByRole('button', { name: button })).toHaveStyle({
        width: '20%',
      });
    }
  });

  it('uses the width inside the app frame without charging landscape insets twice', () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 680, height: 360, scale: 3, fontScale: 2 });
    const screen = render(
      <SafeAreaProvider
        initialMetrics={{
          insets: { ...insets, left: 44, right: 44 },
          frame: { ...frame, width: 680 },
        }}
      >
        <CustomTabBar {...createProps()} />
      </SafeAreaProvider>
    );
    const bar = screen.getByTestId('custom-tab-bar');
    fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 592 } } });
    expect(StyleSheet.flatten(bar.props.style).paddingLeft).toBeUndefined();
    expect(StyleSheet.flatten(bar.props.style).paddingRight).toBeUndefined();
    expect(screen.queryByTestId('scrollable-tabs')).toBeNull();
  });

  it('emits the Add tab press without navigating when the Add button is pressed', () => {
    const props = createProps();
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <CustomTabBar {...props} />
      </SafeAreaProvider>
    );

    fireEvent.press(screen.getByLabelText('Add'));

    expect(props.navigation.emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: 'Add-key',
      canPreventDefault: true,
    });
    expect(props.navigation.navigate).not.toHaveBeenCalled();
  });
});
