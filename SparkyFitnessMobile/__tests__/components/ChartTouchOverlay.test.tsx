import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import ChartTouchOverlay, {
  CHART_TOUCH_LONG_PRESS_DELAY_MS,
  TAP_MAX_DURATION_MS,
  buildChartTouchZones,
  type ChartTouchLayout,
} from '../../src/components/ChartTouchOverlay';

const layout: ChartTouchLayout = {
  chartBounds: {
    left: 0,
    right: 60,
    top: 5,
    bottom: 45,
  },
  points: [
    { x: 10, xValue: '2026-03-01', y: 30, yValue: 1000 },
    { x: 30, xValue: '2026-03-02', y: 20, yValue: 2000 },
    { x: 50, xValue: '2026-03-03', y: 10, yValue: 3000 },
  ],
};

const createTouchEvent = (locationX: number, locationY: number) => ({
  nativeEvent: {
    changedTouches: [{ locationX, locationY }],
    touches: [{ locationX, locationY }],
    locationX,
    locationY,
  },
});

/**
 * A release with a second finger still down: `touches` (still-active) and
 * `changedTouches` (the finger that just ended) genuinely disagree, unlike every
 * `createTouchEvent` fixture above, where they're always identical.
 */
const createReleaseWithLingeringTouch = (
  released: { x: number; y: number },
  stillDown: { x: number; y: number }
) => ({
  nativeEvent: {
    changedTouches: [{ locationX: released.x, locationY: released.y }],
    touches: [{ locationX: stillDown.x, locationY: stillDown.y }],
  },
});

describe('ChartTouchOverlay', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('builds touch zones from the midpoints between plotted points', () => {
    expect(buildChartTouchZones(layout.points, layout.chartBounds)).toEqual([
      { index: 0, left: 0, width: 20 },
      { index: 1, left: 20, width: 20 },
      { index: 2, left: 40, width: 20 },
    ]);
  });

  it('waits for the long press delay before selecting a zone', () => {
    const onSelect = jest.fn();
    const onClear = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onClear={onClear}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );

    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });

    expect(onSelect).toHaveBeenCalledWith(1);

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 20)
    );

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('cancels activation when the touch turns into a drag before the delay', () => {
    const onSelect = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(25, 35)
    );

    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('updates the selected zone while dragging after activation', () => {
    const onSelect = jest.fn();
    const onClear = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onClear={onClear}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(10, 20)
    );
    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(45, 20)
    );

    expect(onSelect).toHaveBeenNthCalledWith(1, 0);
    expect(onSelect).toHaveBeenNthCalledWith(2, 2);
  });

  it('calls onTap with the released zone when the touch releases before the long press delay', () => {
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={jest.fn()}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 20)
    );

    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith(1);
  });

  it('never publishes the tooltip for a quick release, even after the hold timer has fired', () => {
    // A real tap -- including a mouse click in an emulator -- routinely takes longer than
    // CHART_TOUCH_LONG_PRESS_DELAY_MS (100ms), so that activation timer has often already
    // fired by the time of release. When a caller asks for onTap, the tooltip must stay
    // suppressed through the whole tap-ambiguity window (TAP_MAX_DURATION_MS) so a release
    // that turns out to be a tap never paints a flash of tooltip data the user is about to
    // be navigated away from.
    const onSelect = jest.fn();
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });

    expect(onSelect).not.toHaveBeenCalled();

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 20)
    );

    expect(onSelect).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledWith(1);
  });

  it('publishes the held selection once the tap window elapses without releasing', () => {
    const onSelect = jest.fn();
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(
        TAP_MAX_DURATION_MS - CHART_TOUCH_LONG_PRESS_DELAY_MS
      );
    });

    expect(onSelect).toHaveBeenCalledWith(1);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('does not call onTap for a genuine hold well past the tap window', () => {
    const onSelect = jest.fn();
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    act(() => {
      jest.advanceTimersByTime(TAP_MAX_DURATION_MS + 100);
    });
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 20)
    );

    expect(onSelect).toHaveBeenCalledWith(1);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('does not call onTap when the touch moved past the cancel threshold before releasing', () => {
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={jest.fn()}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(25, 35)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 35)
    );

    expect(onTap).not.toHaveBeenCalled();
  });

  it('resolves the tapped zone from the release position, not a stale earlier point', () => {
    // No touchMove between start and end: lastPointRef would otherwise still hold the
    // touchStart position, resolving the wrong zone for a release right at a boundary.
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={jest.fn()}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(19, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(21, 20)
    );

    expect(onTap).toHaveBeenCalledWith(1);
  });

  it('resolves the release zone from the ended touch, not a finger still down', () => {
    // Resting a second finger nearby is how this actually happens: `touches` still
    // lists it after the first finger lifts, so preferring `touches` over
    // `changedTouches` would resolve the release against the wrong finger entirely.
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={jest.fn()}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(19, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createReleaseWithLingeringTouch({ x: 19, y: 20 }, { x: 21, y: 20 })
    );

    expect(onTap).toHaveBeenCalledWith(0);
  });

  it('never taps once a second finger has been present, even if a different finger drags and releases', () => {
    // Neither `touches[0]` nor `changedTouches[0]` carry a stable per-finger identity in
    // this component, so once more than one finger has been down there is no reliable way
    // to tell which finger's release this is. Finger A starts the gesture and stays put;
    // finger B joins, drags far away and releases -- without tracking real touch
    // identifiers, start/move handling can keep reading A (so the move-cancel threshold
    // never trips) while the release handler correctly reads B's distant position,
    // producing a tap for a gesture that was actually an unrelated drag.
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={jest.fn()}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    // Finger A alone.
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(19, 20)
    );

    // Finger B joins -- touches now reports both fingers down.
    fireEvent(screen.getByTestId('touch-overlay'), 'touchStart', {
      nativeEvent: {
        touches: [
          { locationX: 19, locationY: 20 },
          { locationX: 21, locationY: 20 },
        ],
        changedTouches: [{ locationX: 21, locationY: 20 }],
      },
    });

    // Finger B drags far away while A stays put.
    fireEvent(screen.getByTestId('touch-overlay'), 'touchMove', {
      nativeEvent: {
        touches: [
          { locationX: 19, locationY: 20 },
          { locationX: 55, locationY: 20 },
        ],
      },
    });

    // Finger B releases; A is still down.
    fireEvent(screen.getByTestId('touch-overlay'), 'touchEnd', {
      nativeEvent: {
        touches: [{ locationX: 19, locationY: 20 }],
        changedTouches: [{ locationX: 55, locationY: 20 }],
      },
    });

    expect(onTap).not.toHaveBeenCalled();
  });

  it('keeps a tap cancelled if movement ever exceeded the threshold, even after returning to the start', () => {
    // Once the hold activates, ordinary drag tracking no longer re-checks the
    // cancel threshold (dragging across columns is the point). Without remembering
    // that the threshold was crossed at all, a drag-then-return-then-release would
    // wrongly read as a tap because the net displacement from start to end is zero.
    const onSelect = jest.fn();
    const onTap = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onTap={onTap}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(25, 20)
    );
    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(55, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(25, 20)
    );
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchEnd',
      createTouchEvent(25, 20)
    );

    expect(onTap).not.toHaveBeenCalled();
  });

  it('reports the raw touch point via onPointMove on every update, even within the same zone', () => {
    const onSelect = jest.fn();
    const onPointMove = jest.fn();
    const screen = render(
      <ChartTouchOverlay
        layout={layout}
        onSelect={onSelect}
        onPointMove={onPointMove}
        testIDPrefix="touch-overlay"
      />
    );

    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchStart',
      createTouchEvent(10, 20)
    );
    act(() => {
      jest.advanceTimersByTime(CHART_TOUCH_LONG_PRESS_DELAY_MS);
    });

    expect(onPointMove).toHaveBeenLastCalledWith({ x: 10, y: 20 });

    // Still inside zone 0 (0-20), so onSelect does not refire, but onPointMove still
    // reports the moved position -- a caller reading finer-grained position (e.g. which
    // stacked segment a point falls in) needs every update, not just zone changes.
    fireEvent(
      screen.getByTestId('touch-overlay'),
      'touchMove',
      createTouchEvent(5, 35)
    );

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onPointMove).toHaveBeenLastCalledWith({ x: 5, y: 35 });
  });
});
