import React, { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import HideableHeader, {
  DEFAULT_HIDEABLE_HEADER_HEIGHT,
} from '../../src/components/HideableHeader';
import { useTabBarVisibilityStore } from '../../src/stores/tabBarVisibilityStore';

describe('HideableHeader', () => {
  beforeEach(() => {
    useTabBarVisibilityStore.setState({ hidden: false });
    jest
      .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
      .mockResolvedValue(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('overlays the header and translates via transform instead of mutating marginTop', async () => {
    await render(
      <HideableHeader header={<Text>Dashboard</Text>}>
        <Text>Body</Text>
      </HideableHeader>
    );
    await act(async () => {});

    const overlay = screen.getByTestId('hideable-header-overlay');
    const animated = screen.getByTestId('hideable-header-animated');

    expect(StyleSheet.flatten(overlay.props.style)).toMatchObject({
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      overflow: 'hidden',
    });
    expect(overlay.props.pointerEvents).toBe('box-none');
    expect(StyleSheet.flatten(animated.props.style)).toEqual({
      transform: [{ translateY: 0 }],
    });
    expect(StyleSheet.flatten(animated.props.style)).not.toHaveProperty(
      'marginTop'
    );

    await act(async () => {
      useTabBarVisibilityStore.setState({ hidden: true });
    });

    expect(
      screen.getByTestId('hideable-header-overlay').props.pointerEvents
    ).toBe('none');
    // Hidden from accessibility queries by default when collapsed.
    expect(screen.queryByTestId('hideable-header-animated')).toBeNull();
    const hiddenAnimated = screen.getByTestId('hideable-header-animated', {
      includeHiddenElements: true,
    });
    expect(hiddenAnimated.props.accessibilityElementsHidden).toBe(true);
    expect(hiddenAnimated.props.importantForAccessibility).toBe(
      'no-hide-descendants'
    );
    expect(StyleSheet.flatten(hiddenAnimated.props.style)).toEqual({
      transform: [{ translateY: -DEFAULT_HIDEABLE_HEADER_HEIGHT }],
    });
  });

  it('reports measured header height changes and translates by the measured height', async () => {
    const onHeightChange = jest.fn();
    await render(
      <HideableHeader
        header={<Text>Dashboard</Text>}
        onHeightChange={onHeightChange}
      >
        <Text>Body</Text>
      </HideableHeader>
    );
    await act(async () => {});

    await act(async () => {
      fireEvent(screen.getByTestId('hideable-header-content'), 'layout', {
        nativeEvent: { layout: { width: 390, height: 132, x: 0, y: 0 } },
      });
    });

    expect(onHeightChange).toHaveBeenCalledWith(132);

    await act(async () => {
      useTabBarVisibilityStore.setState({ hidden: true });
    });

    expect(
      StyleSheet.flatten(
        screen.getByTestId('hideable-header-animated', {
          includeHiddenElements: true,
        }).props.style
      )
    ).toEqual({
      transform: [{ translateY: -132 }],
    });
  });

  it('stays visible and interactive when a screen reader is active', async () => {
    jest
      .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
      .mockResolvedValue(true);

    await render(
      <HideableHeader header={<Text>Diary</Text>}>
        <Text>Body</Text>
      </HideableHeader>
    );
    await act(async () => {});

    await act(async () => {
      useTabBarVisibilityStore.setState({ hidden: true });
    });

    expect(
      screen.getByTestId('hideable-header-overlay').props.pointerEvents
    ).toBe('box-none');
    expect(
      StyleSheet.flatten(
        screen.getByTestId('hideable-header-animated').props.style
      )
    ).toEqual({
      transform: [{ translateY: 0 }],
    });
  });

  it('keeps children mounted when the header toggles to null and back', async () => {
    const mounts = jest.fn();
    const unmounts = jest.fn();

    function TrackedChild() {
      useEffect(() => {
        mounts();
        return () => unmounts();
      }, []);
      return <Text>Body</Text>;
    }

    const { rerender } = await render(
      <HideableHeader header={<Text>Diary</Text>}>
        <TrackedChild />
      </HideableHeader>
    );
    await act(async () => {});

    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();

    await rerender(
      <HideableHeader header={null}>
        <TrackedChild />
      </HideableHeader>
    );

    expect(screen.queryByTestId('hideable-header-overlay')).toBeNull();
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();

    await rerender(
      <HideableHeader header={<Text>Diary</Text>}>
        <TrackedChild />
      </HideableHeader>
    );

    expect(screen.getByTestId('hideable-header-overlay')).toBeTruthy();
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
  });
});
