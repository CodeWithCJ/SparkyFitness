import React, { useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeSyntheticEvent,
  type NativeTouchEvent,
} from 'react-native';
import type { ChartBounds, PointsArray } from 'victory-native';

export type ChartTouchLayout = {
  chartBounds: ChartBounds | null;
  points: PointsArray;
};

type ChartLayoutReporterProps = {
  chartBounds: ChartBounds;
  points: PointsArray;
  onChange: (layout: ChartTouchLayout) => void;
};

type ChartTouchOverlayProps = {
  layout: ChartTouchLayout;
  onSelect: (index: number) => void;
  onClear?: () => void;
  /**
   * Fires with the raw touch point on every update once the long press has activated,
   * independent of whether the selected zone (index) changed. Callers that need
   * finer-grained position than the zone index -- e.g. which stacked segment a point
   * falls in -- read this instead of `onSelect`.
   */
  onPointMove?: (point: TouchPoint) => void;
  /**
   * Fires once on a release that never activated the long-press hold (a plain tap) and
   * never moved past the move-cancel threshold, with the zone index under the release
   * point. Never fires for a long-press release (that is `onSelect`/`onClear`) or for a
   * touch that moved past the threshold or was cancelled/terminated.
   */
  onTap?: (index: number) => void;
  testIDPrefix?: string;
};

type ChartTouchZone = {
  index: number;
  left: number;
  width: number;
};

export type TouchPoint = {
  x: number;
  y: number;
};

export const EMPTY_CHART_TOUCH_LAYOUT: ChartTouchLayout = {
  chartBounds: null,
  points: [] as PointsArray,
};

export const CHART_TOUCH_LONG_PRESS_DELAY_MS = 100;
const MOVE_CANCEL_THRESHOLD_PX = 8;
/**
 * A release inside this window, with the touch never moving past
 * MOVE_CANCEL_THRESHOLD_PX, is a tap -- judged on its own, independent of
 * CHART_TOUCH_LONG_PRESS_DELAY_MS, which exists only to let a parent pager or scroll
 * view win a drag before the tooltip hold activates. A real tap (including a mouse
 * click in an emulator) routinely takes longer than that 100ms activation delay, so by
 * the time of release the hold has often already activated -- that must not disqualify
 * the release from also being a tap. The window is generous enough to comfortably
 * outlast a real tap while staying clearly shorter than someone deliberately holding to
 * read the tooltip, in the same ballpark as Android's and iOS's own long-press
 * recognition thresholds (400ms / 500ms).
 *
 * While a caller asks for `onTap`, this window also holds back `onSelect` itself: the
 * tooltip is not published to the caller until the touch has survived past this point
 * without releasing. Otherwise the tooltip would flash into view at the 100ms mark on
 * every tap slower than that (effectively all of them) only to be cleared again a
 * moment later when the release turns out to be a tap -- publishing the zone the touch
 * is over is deferred, not the touch tracking itself, so a drag across columns still
 * updates live once this window has passed.
 */
export const TAP_MAX_DURATION_MS = 400;

export const createChartTouchLayoutSignature = (
  layout: ChartTouchLayout
): string => {
  if (!layout.chartBounds || layout.points.length === 0) {
    return 'empty';
  }

  const { chartBounds, points } = layout;
  const pointSignature = points
    .map(
      (point) => `${point.x}:${String(point.xValue)}:${String(point.yValue)}`
    )
    .join('|');

  return [
    chartBounds.left,
    chartBounds.right,
    chartBounds.top,
    chartBounds.bottom,
    pointSignature,
  ].join(';');
};

export const buildChartTouchZones = (
  points: PointsArray,
  chartBounds: ChartBounds | null
): ChartTouchZone[] => {
  if (!chartBounds || points.length === 0) {
    return [];
  }

  return points.map((point, index) => {
    const previousPoint = points[index - 1];
    const nextPoint = points[index + 1];

    const leftEdge =
      index === 0 ? chartBounds.left : (previousPoint.x + point.x) / 2;
    const rightEdge =
      index === points.length - 1
        ? chartBounds.right
        : (point.x + nextPoint.x) / 2;

    return {
      index,
      left: Math.max(chartBounds.left, leftEdge),
      width: Math.max(
        1,
        Math.min(chartBounds.right, rightEdge) -
          Math.max(chartBounds.left, leftEdge)
      ),
    };
  });
};

const locationOf = (
  touch: { locationX?: number; locationY?: number } | undefined
): TouchPoint | null => {
  if (
    !touch ||
    typeof touch.locationX !== 'number' ||
    typeof touch.locationY !== 'number'
  ) {
    return null;
  }

  return { x: touch.locationX, y: touch.locationY };
};

const getTouchPoint = (
  event:
    NativeSyntheticEvent<NativeTouchEvent> | GestureResponderEvent | undefined
): TouchPoint | null => {
  const nativeEvent = event?.nativeEvent;

  if (!nativeEvent) {
    return null;
  }

  return locationOf(
    nativeEvent.touches?.[0] ?? nativeEvent.changedTouches?.[0] ?? nativeEvent
  );
};

/**
 * Like `getTouchPoint`, but for a release: `touches` lists fingers still down (another
 * resting nearby, not the one that just lifted), while the ended finger is in
 * `changedTouches`. Preferring `touches` here would resolve the release against
 * whichever finger happens to remain, not the one the gesture was tracking.
 */
const getReleasedTouchPoint = (
  event:
    NativeSyntheticEvent<NativeTouchEvent> | GestureResponderEvent | undefined
): TouchPoint | null => {
  const nativeEvent = event?.nativeEvent;

  if (!nativeEvent) {
    return null;
  }

  return locationOf(
    nativeEvent.changedTouches?.[0] ?? nativeEvent.touches?.[0] ?? nativeEvent
  );
};

/**
 * None of this component's touch handling tracks a finger's identifier across the
 * gesture -- every read is array index 0 of whichever `touches`/`changedTouches` the
 * event carries. That is fine for the existing hold-for-tooltip path (worst case, a
 * stray reading briefly nudges a tooltip), but not for `onTap`, which can navigate: once
 * a second finger has been observed, there is no reliable way to tell whether a later
 * release belongs to the originally tracked finger or a different one.
 */
const hasMultipleTouches = (
  event:
    NativeSyntheticEvent<NativeTouchEvent> | GestureResponderEvent | undefined
): boolean => (event?.nativeEvent?.touches?.length ?? 0) > 1;

const isPointInsideChartBounds = (
  point: TouchPoint,
  chartBounds: ChartBounds
): boolean =>
  point.x >= chartBounds.left &&
  point.x <= chartBounds.right &&
  point.y >= chartBounds.top &&
  point.y <= chartBounds.bottom;

const getDistanceMoved = (start: TouchPoint, current: TouchPoint): number =>
  Math.hypot(current.x - start.x, current.y - start.y);

const findZoneIndexForPoint = (
  point: TouchPoint,
  zones: ChartTouchZone[],
  chartBounds: ChartBounds,
  requireInBounds: boolean
): number | null => {
  if (requireInBounds && !isPointInsideChartBounds(point, chartBounds)) {
    return null;
  }

  const clampedX = Math.min(
    chartBounds.right,
    Math.max(chartBounds.left, point.x)
  );

  for (let index = 0; index < zones.length; index += 1) {
    const zone = zones[index];

    if (!zone) {
      continue;
    }

    if (index === zones.length - 1 || clampedX < zone.left + zone.width) {
      return zone.index;
    }
  }

  return null;
};

export const ChartLayoutReporter: React.FC<ChartLayoutReporterProps> = ({
  chartBounds,
  points,
  onChange,
}) => {
  useEffect(() => {
    onChange({ chartBounds, points });
  }, [chartBounds, onChange, points]);

  return null;
};

const ChartTouchOverlay: React.FC<ChartTouchOverlayProps> = ({
  layout,
  onSelect,
  onClear,
  onPointMove,
  onTap,
  testIDPrefix,
}) => {
  const zones = useMemo(
    () => buildChartTouchZones(layout.points, layout.chartBounds),
    [layout.chartBounds, layout.points]
  );
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapWindowTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const startPointRef = useRef<TouchPoint | null>(null);
  const lastPointRef = useRef<TouchPoint | null>(null);
  const touchStartedAtRef = useRef<number | null>(null);
  const isSelectionActiveRef = useRef(false);
  const selectedIndexRef = useRef<number | null>(null);
  const pendingIndexRef = useRef<number | null>(null);
  const exceededMoveThresholdRef = useRef(false);
  const multiTouchDetectedRef = useRef(false);

  const clearActivationTimeout = () => {
    if (!timeoutRef.current) {
      return;
    }

    clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
  };

  const clearTapWindowTimeout = () => {
    if (!tapWindowTimeoutRef.current) {
      return;
    }

    clearTimeout(tapWindowTimeoutRef.current);
    tapWindowTimeoutRef.current = null;
  };

  const publishSelection = (index: number) => {
    if (index === selectedIndexRef.current) {
      return;
    }

    selectedIndexRef.current = index;
    onSelect(index);
  };

  const isWithinTapWindow = () =>
    touchStartedAtRef.current != null &&
    Date.now() - touchStartedAtRef.current < TAP_MAX_DURATION_MS;

  const updateSelection = (
    point: TouchPoint | null,
    requireInBounds: boolean
  ) => {
    if (!point || !layout.chartBounds || !zones.length) {
      return;
    }

    onPointMove?.(point);

    const nextIndex = findZoneIndexForPoint(
      point,
      zones,
      layout.chartBounds,
      requireInBounds
    );

    if (nextIndex == null) {
      return;
    }

    if (onTap && isWithinTapWindow()) {
      // Track position internally, but hold back the tooltip itself until the tap
      // window has passed -- see TAP_MAX_DURATION_MS.
      pendingIndexRef.current = nextIndex;
      return;
    }

    publishSelection(nextIndex);
  };

  const resetGesture = (
    wasRelease: boolean,
    releasePoint: TouchPoint | null = null
  ) => {
    clearActivationTimeout();
    clearTapWindowTimeout();

    const releasedInTapWindow = isWithinTapWindow();
    const stayedUnderMoveThreshold = !exceededMoveThresholdRef.current;
    // Prefer the release event's own coordinates: lastPointRef only reflects the most
    // recent touchMove, which a release with no intervening move would leave stale.
    const tapPoint = releasePoint ?? lastPointRef.current;

    const tapIndex =
      wasRelease &&
      releasedInTapWindow &&
      stayedUnderMoveThreshold &&
      !multiTouchDetectedRef.current &&
      tapPoint &&
      layout.chartBounds
        ? findZoneIndexForPoint(tapPoint, zones, layout.chartBounds, true)
        : null;

    const shouldClear =
      isSelectionActiveRef.current || selectedIndexRef.current != null;

    startPointRef.current = null;
    lastPointRef.current = null;
    touchStartedAtRef.current = null;
    isSelectionActiveRef.current = false;
    selectedIndexRef.current = null;
    pendingIndexRef.current = null;
    exceededMoveThresholdRef.current = false;
    multiTouchDetectedRef.current = false;

    if (shouldClear) {
      onClear?.();
    }

    if (tapIndex != null) {
      onTap?.(tapIndex);
    }
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (tapWindowTimeoutRef.current) {
        clearTimeout(tapWindowTimeoutRef.current);
      }
    };
  }, []);

  if (!layout.chartBounds || !zones.length) {
    return null;
  }

  const chartBounds = layout.chartBounds;

  const beginTrackingTouch = (
    event: NativeSyntheticEvent<NativeTouchEvent>
  ) => {
    if (hasMultipleTouches(event)) {
      // A second finger joined a gesture already in flight -- leave that gesture's
      // tracking alone (restarting it here would hijack it to whichever finger
      // touches[0] now resolves to) and just disqualify it from ever being a tap.
      multiTouchDetectedRef.current = true;
      return;
    }

    const point = getTouchPoint(event);

    resetGesture(false);

    if (!point || !isPointInsideChartBounds(point, chartBounds)) {
      return;
    }

    startPointRef.current = point;
    lastPointRef.current = point;
    touchStartedAtRef.current = Date.now();
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null;
      isSelectionActiveRef.current = true;
      // Wait for an intentional hold so parent scroll and pager gestures win.
      updateSelection(lastPointRef.current, true);
    }, CHART_TOUCH_LONG_PRESS_DELAY_MS);

    if (onTap) {
      tapWindowTimeoutRef.current = setTimeout(() => {
        tapWindowTimeoutRef.current = null;
        // Past the tap window without releasing -- this is a genuine hold now, so
        // publish whatever zone the touch is currently over.
        if (pendingIndexRef.current != null) {
          publishSelection(pendingIndexRef.current);
        }
      }, TAP_MAX_DURATION_MS);
    }
  };

  const handleTouchMove = (
    event: NativeSyntheticEvent<NativeTouchEvent> | GestureResponderEvent
  ) => {
    if (hasMultipleTouches(event)) {
      multiTouchDetectedRef.current = true;
    }

    const point = getTouchPoint(event);

    if (!point) {
      return;
    }

    lastPointRef.current = point;

    if (
      startPointRef.current &&
      getDistanceMoved(startPointRef.current, point) > MOVE_CANCEL_THRESHOLD_PX
    ) {
      // Sticky for the rest of the gesture -- a drag that later returns to the start
      // must still disqualify a tap, not just the instantaneous displacement at release.
      exceededMoveThresholdRef.current = true;
    }

    if (!isSelectionActiveRef.current) {
      if (exceededMoveThresholdRef.current) {
        clearActivationTimeout();
        clearTapWindowTimeout();
        startPointRef.current = null;
        lastPointRef.current = null;
        pendingIndexRef.current = null;
      }

      return;
    }

    updateSelection(point, false);
  };

  return (
    <View
      style={StyleSheet.absoluteFill}
      testID={testIDPrefix}
      onTouchStart={beginTrackingTouch}
      onTouchMove={handleTouchMove}
      onTouchEnd={(event) => resetGesture(true, getReleasedTouchPoint(event))}
      onTouchCancel={() => resetGesture(false)}
      onMoveShouldSetResponderCapture={() => isSelectionActiveRef.current}
      onMoveShouldSetResponder={() => isSelectionActiveRef.current}
      onResponderMove={handleTouchMove}
      onResponderRelease={(event) =>
        resetGesture(true, getReleasedTouchPoint(event))
      }
      onResponderTerminate={() => resetGesture(false)}
      onResponderTerminationRequest={() => !isSelectionActiveRef.current}
    />
  );
};

export default ChartTouchOverlay;
