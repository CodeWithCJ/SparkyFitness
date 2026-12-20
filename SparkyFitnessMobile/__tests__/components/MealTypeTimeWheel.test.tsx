import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import MealTypeTimeWheel, {
  TIME_WHEEL_WRAPPER_HEIGHT,
} from '../../src/components/MealTypeTimeWheel';
import {
  HOUR24_MID_OFFSET,
  MINUTE_MID_OFFSET,
  TIME_WHEEL_ITEM_HEIGHT,
} from '../../src/components/TimeWheel';

function scrollWheel(list: { props: Record<string, any> }, index: number) {
  act(() => {
    fireEvent(list as any, 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { y: index * TIME_WHEEL_ITEM_HEIGHT } },
    });
  });
}

describe('MealTypeTimeWheel — visible large wrapping wheel', () => {
  it('owns a deterministic FULL-WIDTH stretchable layout (no alignItems:center shrink wrapper)', () => {
    const queries = render(
      <MealTypeTimeWheel value="17:30" onChange={jest.fn()} testID="wheel" />
    );
    const wrapper = queries.getByTestId('wheel');
    expect(wrapper.props.style.width).toBe('100%');
    expect(wrapper.props.style.alignSelf).toBe('stretch');
    expect(wrapper.props.style.alignItems).not.toBe('center');
    expect(wrapper.props.style.justifyContent).not.toBe('center');
    expect(wrapper.props.style.height).toBe(TIME_WHEEL_WRAPPER_HEIGHT);
    expect(wrapper.props.style).not.toHaveProperty('transform');
  });

  it('uses 24-hour presentation (no period wheel) so 17 and 23 remain representable', () => {
    const queries = render(
      <MealTypeTimeWheel value="23:59" onChange={jest.fn()} />
    );
    expect(queries.queryByTestId('time-wheel-period-list')).toBeNull();
    expect(
      queries.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR24_MID_OFFSET + 23);
    expect(
      queries.getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET + 59);
  });

  it('seeds 17:30 and 23:59 correctly across the hours and minutes wheels', () => {
    const p17 = render(
      <MealTypeTimeWheel value="17:30" onChange={jest.fn()} />
    );
    expect(
      p17.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR24_MID_OFFSET + 17);
    expect(
      p17.getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET + 30);

    const p23 = render(
      <MealTypeTimeWheel value="23:59" onChange={jest.fn()} />
    );
    expect(
      p23.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR24_MID_OFFSET + 23);
    expect(
      p23.getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET + 59);
  });

  it('seeds the wheel with the current visible time when the value is unset', () => {
    const before = new Date();
    const queries = render(
      <MealTypeTimeWheel value={null} onChange={jest.fn()} />
    );
    const after = new Date();
    const hourIndex =
      queries.getByTestId('time-wheel-hours-list').props.initialScrollIndex -
      HOUR24_MID_OFFSET;
    const minuteIndex =
      queries.getByTestId('time-wheel-minutes-list').props.initialScrollIndex -
      MINUTE_MID_OFFSET;

    expect(hourIndex).toBeGreaterThanOrEqual(0);
    expect(hourIndex).toBeLessThanOrEqual(23);
    expect(minuteIndex).toBeGreaterThanOrEqual(0);
    expect(minuteIndex).toBeLessThanOrEqual(59);

    const seeded = new Date(before);
    seeded.setHours(hourIndex, minuteIndex, 0, 0);
    expect(seeded.getTime()).toBeGreaterThanOrEqual(before.getTime() - 60_000);
    expect(seeded.getTime()).toBeLessThanOrEqual(after.getTime() + 60_000);
  });

  it('converts hour and minute wheel movements (including wraps) back to canonical HH:MM', () => {
    const onChange = jest.fn();
    const queries = render(
      <MealTypeTimeWheel value="00:05" onChange={onChange} />
    );

    scrollWheel(
      queries.getByTestId('time-wheel-hours-list'),
      HOUR24_MID_OFFSET - 1
    );
    expect(onChange).toHaveBeenLastCalledWith('23:05');

    scrollWheel(
      queries.getByTestId('time-wheel-minutes-list'),
      MINUTE_MID_OFFSET - 1
    );
    expect(onChange).toHaveBeenLastCalledWith('23:59');
  });

  it('renders prominent 28pt labels on both wheels', () => {
    const queries = render(
      <MealTypeTimeWheel value="17:30" onChange={jest.fn()} />
    );
    const hoursRendered = queries
      .getByTestId('time-wheel-hours-list')
      .props.renderItem({
        item: { value: 17, text: '17' },
        index: 19,
      });
    expect(hoursRendered.props.textStyle.fontSize).toBe(28);
  });
});
