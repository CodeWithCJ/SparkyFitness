import React from 'react';
import { BackHandler, Platform } from 'react-native';
import { render, act, fireEvent } from '@testing-library/react-native';
import TimeSheet, { type TimeSheetRef } from '../../src/components/TimeSheet';
import {
  HOUR12_MID_OFFSET,
  HOUR24_MID_OFFSET,
  MINUTE_MID_OFFSET,
  TIME_WHEEL_ITEM_HEIGHT,
} from '../../src/components/TimeWheel';
import { usePreferences } from '../../src/hooks/usePreferences';

const mockModal: {
  present: jest.Mock;
  dismiss: jest.Mock;
  props: {
    onAnimate?: (from: number, to: number) => void;
    onChange?: (index: number) => void;
    onDismiss?: () => void;
  } | null;
} = { present: jest.fn(), dismiss: jest.fn(), props: null };

jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule: typeof import('react') = require('react');
  const { View }: typeof import('react-native') = require('react-native');
  type MockModalProps = React.PropsWithChildren<
    NonNullable<typeof mockModal.props>
  >;
  return {
    BottomSheetModal: ReactModule.forwardRef<
      { present: () => void; dismiss: () => void },
      MockModalProps
    >((props, ref) => {
      ReactModule.useEffect(() => {
        mockModal.props = props;
      });
      ReactModule.useImperativeHandle(ref, () => ({
        present: mockModal.present,
        dismiss: mockModal.dismiss,
      }));
      return <View testID="bottom-sheet-modal">{props.children}</View>;
    }),
    BottomSheetView: ({ children }: React.PropsWithChildren) => (
      <View>{children}</View>
    ),
    BottomSheetScrollView: ({ children }: React.PropsWithChildren) => (
      <View>{children}</View>
    ),
  };
});

jest.mock('../../src/hooks/usePreferences');

function scrollWheel(list: { props: Record<string, any> }, index: number) {
  act(() => {
    fireEvent(list as any, 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { y: index * TIME_WHEEL_ITEM_HEIGHT } },
    });
  });
}

describe('TimeSheet', () => {
  const mockedUsePreferences = usePreferences as jest.MockedFunction<
    typeof usePreferences
  >;

  beforeEach(() => {
    jest.clearAllMocks();
    mockModal.props = null;
  });

  it('uses 24-hour presentation (no period wheel) when preferences set time_format to HH:mm', () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const queries = render(
      <TimeSheet value="13:30" onSelectTime={jest.fn()} />
    );
    expect(queries.queryByTestId('time-wheel-period-list')).toBeNull();
    expect(
      queries.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR24_MID_OFFSET + 13);
  });

  it('uses 12-hour presentation (period wheel shown) when preferences set time_format to h:mm A', () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'h:mm A' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const queries = render(
      <TimeSheet value="13:30" onSelectTime={jest.fn()} />
    );
    expect(queries.getByTestId('time-wheel-period-list')).toBeTruthy();
    expect(
      queries.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR12_MID_OFFSET + 1);
    expect(
      queries.getByTestId('time-wheel-period-list').props.initialScrollIndex
    ).toBe(1);
  });

  it('explicit timeFormat prop overrides preferences', () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'h:mm A' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const queries = render(
      <TimeSheet value="13:30" onSelectTime={jest.fn()} timeFormat="HH:mm" />
    );
    expect(queries.queryByTestId('time-wheel-period-list')).toBeNull();
    expect(
      queries.getByTestId('time-wheel-hours-list').props.initialScrollIndex
    ).toBe(HOUR24_MID_OFFSET + 13);
  });

  it('calls onSelectTime when time changes and Done is clicked', () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const onSelectTime = jest.fn();
    const ref = React.createRef<TimeSheetRef>();
    const queries = render(
      <TimeSheet ref={ref} value="13:30" onSelectTime={onSelectTime} />
    );

    act(() => {
      ref.current?.present();
    });

    scrollWheel(
      queries.getByTestId('time-wheel-hours-list'),
      HOUR24_MID_OFFSET + 14
    );
    scrollWheel(
      queries.getByTestId('time-wheel-minutes-list'),
      MINUTE_MID_OFFSET + 45
    );

    expect(onSelectTime).toHaveBeenLastCalledWith('14:45');

    const doneButton = queries.getByText('Done');
    fireEvent.press(doneButton);

    expect(onSelectTime).toHaveBeenLastCalledWith('14:45');
  });

  it('wraps minutes upward from :05 to :59 without changing the hour', () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const onSelectTime = jest.fn();
    const ref = React.createRef<TimeSheetRef>();
    const queries = render(
      <TimeSheet
        ref={ref}
        value="09:05"
        onSelectTime={onSelectTime}
        commitOn="done"
      />
    );

    act(() => {
      ref.current?.present('09:05');
    });

    scrollWheel(
      queries.getByTestId('time-wheel-minutes-list'),
      MINUTE_MID_OFFSET - 1
    );
    fireEvent.press(queries.getByText('Done'));

    expect(onSelectTime).toHaveBeenCalledTimes(1);
    expect(onSelectTime).toHaveBeenCalledWith('09:59');
  });

  it("with commitOn='done', reports only the final time when Done is pressed", () => {
    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const onSelectTime = jest.fn();
    const ref = React.createRef<TimeSheetRef>();
    const queries = render(
      <TimeSheet
        ref={ref}
        value="13:30"
        onSelectTime={onSelectTime}
        commitOn="done"
      />
    );

    act(() => {
      ref.current?.present();
    });

    scrollWheel(
      queries.getByTestId('time-wheel-hours-list'),
      HOUR24_MID_OFFSET + 23
    );
    scrollWheel(
      queries.getByTestId('time-wheel-minutes-list'),
      MINUTE_MID_OFFSET + 0
    );
    scrollWheel(
      queries.getByTestId('time-wheel-hours-list'),
      HOUR24_MID_OFFSET + 14
    );
    scrollWheel(
      queries.getByTestId('time-wheel-minutes-list'),
      MINUTE_MID_OFFSET + 45
    );

    expect(onSelectTime).not.toHaveBeenCalled();

    fireEvent.press(queries.getByText('Done'));

    expect(onSelectTime).toHaveBeenCalledTimes(1);
    expect(onSelectTime).toHaveBeenCalledWith('14:45');
  });

  it('swallows Android hardware back while open by dismissing the sheet', () => {
    const osSpy = jest.replaceProperty(Platform, 'OS', 'android');
    const listeners: (() => boolean)[] = [];
    const remove = jest.fn();
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation(((_event: string, handler: () => boolean) => {
        listeners.push(handler);
        return { remove };
      }) as typeof BackHandler.addEventListener);

    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const ref = React.createRef<TimeSheetRef>();
    render(<TimeSheet ref={ref} value="13:30" onSelectTime={jest.fn()} />);

    act(() => {
      ref.current?.present();
    });
    expect(listeners).toHaveLength(0);

    act(() => mockModal.props?.onAnimate?.(-1, 0));
    expect(listeners).toHaveLength(1);

    expect(listeners[0]()).toBe(true);
    expect(mockModal.dismiss).toHaveBeenCalledTimes(1);

    // Mid-close transition keeps the sheet open state until terminal onDismiss.
    act(() => mockModal.props?.onAnimate?.(0, -1));
    expect(remove).not.toHaveBeenCalled();

    act(() => mockModal.props?.onDismiss?.());
    expect(remove).toHaveBeenCalled();

    backSpy.mockRestore();
    osSpy.restore();
  });

  it('takes Android hardware back when the open reports only onChange', () => {
    const osSpy = jest.replaceProperty(Platform, 'OS', 'android');
    const listeners: (() => boolean)[] = [];
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation(((_event: string, handler: () => boolean) => {
        listeners.push(handler);
        return { remove: jest.fn() };
      }) as typeof BackHandler.addEventListener);

    mockedUsePreferences.mockReturnValue({
      preferences: { time_format: 'HH:mm' },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const ref = React.createRef<TimeSheetRef>();
    render(<TimeSheet ref={ref} value="13:30" onSelectTime={jest.fn()} />);

    act(() => {
      ref.current?.present();
    });
    act(() => mockModal.props?.onChange?.(0));
    expect(listeners).toHaveLength(1);

    expect(listeners[0]()).toBe(true);
    expect(mockModal.dismiss).toHaveBeenCalledTimes(1);

    backSpy.mockRestore();
    osSpy.restore();
  });
});
