import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FuelingPlanScreen from '../../src/screens/FuelingPlanScreen';
import {
  cancelFuelingSession,
  getFuelingSession,
  getFuelingStatus,
  startFuelingSession,
} from '../../src/services/fuelingReminders';
import { requestNotificationPermission } from '../../src/services/notifications';

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/components/FuelFoodSheet', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef(({ onSelect }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: jest.fn(),
        dismiss: jest.fn(),
      }));
      return (
        <>
          <Pressable
            testID="pick-gel"
            onPress={() =>
              onSelect({
                id: 'food-1',
                name: 'SIS gel',
                default_variant: {
                  id: 'variant-1',
                  carbs: 22,
                  serving_size: 1,
                  serving_unit: 'serving',
                },
              })
            }
          >
            <Text>gel</Text>
          </Pressable>
          <Pressable
            testID="pick-water"
            onPress={() =>
              onSelect({
                id: 'food-2',
                name: 'Water',
                default_variant: {
                  id: 'variant-2',
                  carbs: 0,
                  serving_size: 250,
                  serving_unit: 'ml',
                },
              })
            }
          >
            <Text>water</Text>
          </Pressable>
        </>
      );
    }),
  };
});

jest.mock('../../src/services/fuelingReminders', () => ({
  getFuelingSession: jest.fn(),
  getFuelingStatus: jest.fn(),
  subscribeFuelingSession: jest.fn(() => () => undefined),
  startFuelingSession: jest.fn(),
  cancelFuelingSession: jest.fn(),
}));

jest.mock('../../src/hooks/useRunGoals', () => ({
  useRunGoals: () => ({ data: null, loaded: true }),
}));

jest.mock('../../src/services/notifications', () => ({
  requestNotificationPermission: jest.fn(),
}));

const mockNavigation = { goBack: jest.fn(), setOptions: jest.fn() } as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const mockGetSession = getFuelingSession as jest.MockedFunction<
  typeof getFuelingSession
>;
const mockGetStatus = getFuelingStatus as jest.MockedFunction<
  typeof getFuelingStatus
>;
// What still waits to be stopped, beside the session the tests set.
let mockUnstopped = false;
const mockStart = startFuelingSession as jest.MockedFunction<
  typeof startFuelingSession
>;
const mockCancel = cancelFuelingSession as jest.MockedFunction<
  typeof cancelFuelingSession
>;
const mockPermission = requestNotificationPermission as jest.MockedFunction<
  typeof requestNotificationPermission
>;

const renderScreen = () =>
  render(
    <FuelingPlanScreen
      navigation={mockNavigation}
      route={{ params: {} } as any}
    />
  );

describe('FuelingPlanScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSession.mockResolvedValue(null);
    mockUnstopped = false;
    // The screen reads the plan and what waits to be stopped in one call.
    mockGetStatus.mockImplementation(async () => ({
      session: await mockGetSession(),
      unstopped: mockUnstopped,
    }));
    mockPermission.mockResolvedValue('granted');
    mockStart.mockResolvedValue({ status: 'scheduled', reminderCount: 6 });
    mockCancel.mockResolvedValue(undefined);
  });

  it('plans a 3 hour moderate run with the intermediate cap', async () => {
    const { getByTestId } = renderScreen();
    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
    expect(getByTestId('fueling-summary').props.children).toBe(
      '60 g/h: take 25 g every 25 min'
    );
  });

  it('suggests no fueling under an hour', async () => {
    const { getByTestId, queryByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('fueling-hours'), '0');
    fireEvent.changeText(getByTestId('fueling-minutes'), '45');
    expect(getByTestId('fueling-none')).toBeTruthy();
    expect(queryByTestId('fueling-summary')).toBeNull();
    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
  });

  it('uses the carbs and portion the person types', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('fueling-carbs-override'), '80');
    fireEvent.changeText(getByTestId('fueling-portion-override'), '40');
    expect(getByTestId('fueling-summary').props.children).toBe(
      '80 g/h: take 40 g every 30 min'
    );
    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
  });

  it('sets the reminders from the plan once notifications are allowed', async () => {
    const { getByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('fueling-start'));
    });

    expect(mockPermission).toHaveBeenCalled();
    expect(mockStart).toHaveBeenCalledTimes(1);
    const call = mockStart.mock.calls[0][0];
    expect(call.portionGrams).toBe(25);
    expect(call.productName).toBe('Energy gel');
    expect(call.offsetsMin[0]).toBe(25);
    expect(call.offsetsMin).toHaveLength(7);
  });

  it('names the product the person typed', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('fueling-product'), '  Maurten 160  ');
    await act(async () => {
      fireEvent.press(getByTestId('fueling-start'));
    });
    expect(mockStart.mock.calls[0][0].productName).toBe('Maurten 160');
  });

  it('uses a chosen saved food for the name, portion and reminders', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('pick-gel'));

    expect(getByTestId('fueling-product').props.value).toBe('SIS gel');
    expect(getByTestId('fueling-portion-override').props.value).toBe('22');
    expect(getByTestId('fueling-food-linked')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByTestId('fueling-start'));
    });
    const call = mockStart.mock.calls[0][0];
    expect(call.portionGrams).toBe(22);
    expect(call.productName).toBe('SIS gel');
    expect(call.food).toEqual({
      foodId: 'food-1',
      variantId: 'variant-1',
      servingSize: 1,
      servingUnit: 'serving',
    });
  });

  it('drops the food link when the portion is changed', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('pick-gel'));
    fireEvent.changeText(getByTestId('fueling-portion-override'), '30');

    await act(async () => {
      fireEvent.press(getByTestId('fueling-start'));
    });
    const call = mockStart.mock.calls[0][0];
    expect(call.portionGrams).toBe(30);
    expect(call.food).toBeNull();
  });

  it('drops the food link when the name is changed or the food cleared', async () => {
    const { getByTestId, queryByTestId } = renderScreen();
    fireEvent.press(getByTestId('pick-gel'));
    fireEvent.changeText(getByTestId('fueling-product'), 'Chews');
    expect(queryByTestId('fueling-food-linked')).toBeNull();

    fireEvent.press(getByTestId('pick-gel'));
    fireEvent.press(getByTestId('fueling-clear-food'));
    expect(queryByTestId('fueling-food-linked')).toBeNull();
  });

  it('refuses a food with no carbohydrates', () => {
    const { getByTestId, queryByTestId } = renderScreen();
    fireEvent.press(getByTestId('pick-water'));
    expect(queryByTestId('fueling-food-linked')).toBeNull();
    expect(getByTestId('fueling-product').props.value).toBe('');
  });

  it('does not schedule anything without notification permission', async () => {
    mockPermission.mockResolvedValue('denied');
    const { getByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('fueling-start'));
    });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('keeps Stop on offer while reminders still wait to be stopped', async () => {
    mockUnstopped = true;
    const { findByTestId, queryByTestId } = renderScreen();

    const again = await findByTestId('fueling-stop-again');
    expect(queryByTestId('fueling-stop')).toBeNull();
    await act(async () => {
      fireEvent.press(again);
    });
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps Stop on offer when the plan cannot be read', async () => {
    mockGetStatus.mockRejectedValueOnce(new Error('read failed'));
    const { findByTestId } = renderScreen();

    expect(await findByTestId('fueling-stop-again')).toBeTruthy();
  });

  it('stops a running session', async () => {
    mockGetSession.mockResolvedValue({
      startAtMs: Date.now(),
      portionGrams: 25,
      productName: 'Energy gel',
      food: null,
      reminderCount: 6,
      notificationIds: ['a'],
    });
    const { findByTestId } = renderScreen();
    const stop = await findByTestId('fueling-stop');
    await act(async () => {
      fireEvent.press(stop);
    });
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  describe('drink reminders', () => {
    it('shows the drink plan once switched on', () => {
      const { getByTestId, queryByTestId } = renderScreen();
      expect(queryByTestId('fueling-drink-summary')).toBeNull();

      fireEvent(getByTestId('fueling-drink-switch'), 'valueChange', true);
      expect(getByTestId('fueling-drink-summary').props.children).toBe(
        '150 ml every 20 min, 450 ml an hour.'
      );
      expect(queryByTestId('fueling-drink-warning')).toBeNull();
    });

    it('warns about a lot of fluid', () => {
      const { getByTestId } = renderScreen();
      fireEvent(getByTestId('fueling-drink-switch'), 'valueChange', true);
      fireEvent.changeText(getByTestId('fueling-drink-interval'), '10');
      fireEvent.changeText(getByTestId('fueling-drink-ml'), '200');
      expect(getByTestId('fueling-drink-warning')).toBeTruthy();
    });

    it('sends the drink reminders with the carbohydrate ones', async () => {
      const { getByTestId } = renderScreen();
      fireEvent(getByTestId('fueling-drink-switch'), 'valueChange', true);
      await act(async () => {
        fireEvent.press(getByTestId('fueling-start'));
      });

      const call = mockStart.mock.calls[0][0];
      expect(call.drink?.mlPerDrink).toBe(150);
      expect(call.drink?.offsetsMin[0]).toBe(20);
      expect(call.offsetsMin).toHaveLength(7);
    });

    it('sends no drink reminders when switched off', async () => {
      const { getByTestId } = renderScreen();
      await act(async () => {
        fireEvent.press(getByTestId('fueling-start'));
      });
      expect(mockStart.mock.calls[0][0].drink).toBeNull();
    });

    it('can remind to drink on a run that needs no fuel', async () => {
      const { getByTestId } = renderScreen();
      fireEvent.changeText(getByTestId('fueling-hours'), '0');
      fireEvent.changeText(getByTestId('fueling-minutes'), '45');
      await act(async () => {
        fireEvent.press(getByTestId('fueling-start'));
      });
      expect(mockStart).not.toHaveBeenCalled();

      fireEvent(getByTestId('fueling-drink-switch'), 'valueChange', true);
      await act(async () => {
        fireEvent.press(getByTestId('fueling-start'));
      });
      const call = mockStart.mock.calls[0][0];
      expect(call.offsetsMin).toEqual([]);
      expect(call.drink?.offsetsMin).toEqual([20, 40]);
    });
  });
});
