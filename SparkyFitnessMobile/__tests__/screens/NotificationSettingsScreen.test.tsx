import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';

import NotificationSettingsScreen from '../../src/screens/NotificationSettingsScreen';
import {
  maybePromptForExactAlarmPermission,
  requestNotificationPermission,
  setNotificationsEnabled,
  setRestTimerNotificationsEnabled,
} from '../../src/services/notifications';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import { markCheckinReminderOfferShown } from '../../src/services/checkinReminderOffer';

jest.mock('../../src/services/notifications', () => ({
  requestNotificationPermission: jest.fn(async () => 'granted'),
  setNotificationsEnabled: jest.fn(async () => undefined),
  setRestTimerNotificationsEnabled: jest.fn(async () => undefined),
  maybePromptForExactAlarmPermission: jest.fn(async () => undefined),
}));

jest.mock('../../src/services/checkinReminderOffer', () => ({
  markCheckinReminderOfferShown: jest.fn(async () => undefined),
}));

jest.mock('../../src/components/NotificationPermissionBanner', () => {
  const ReactModule = require('react');
  return {
    __esModule: true,
    default: ReactModule.forwardRef((_props: unknown, ref: unknown) => {
      ReactModule.useImperativeHandle(ref, () => ({ refresh: jest.fn() }));
      return null;
    }),
  };
});

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));

type MockTimeSheetProps = {
  value: string;
  onSelectTime: (time: string) => void;
};
const mockTimeSheetRenders: MockTimeSheetProps[] = [];
jest.mock('../../src/components/TimeSheet', () => {
  const ReactModule = require('react');
  const MockTimeSheet = ReactModule.forwardRef(
    (props: MockTimeSheetProps, ref: unknown) => {
      ReactModule.useImperativeHandle(ref, () => ({
        present: jest.fn(),
        dismiss: jest.fn(),
      }));
      mockTimeSheetRenders.push(props);
      return null;
    }
  );
  MockTimeSheet.displayName = 'MockTimeSheet';
  return { __esModule: true, default: MockTimeSheet };
});

/** The most recently rendered time sheet currently showing `value`. */
function latestTimeSheet(value: string): MockTimeSheetProps {
  const matches = mockTimeSheetRenders.filter((p) => p.value === value);
  const match = matches[matches.length - 1];
  if (!match) throw new Error(`No time sheet rendered with value ${value}`);
  return match;
}

const mockNavigate = jest.fn();
const mockNavigation = {
  goBack: jest.fn(),
  setOptions: jest.fn(),
  navigate: mockNavigate,
} as never;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

let mockFastingOn = true;
let mockMedicationsOn = true;
let mockOralCareOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) =>
      key === 'fasting'
        ? mockFastingOn
        : key === 'medications'
          ? mockMedicationsOn
          : key === 'oralCare'
            ? mockOralCareOn
            : true,
  }),
}));

let mockConnected = true;
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: mockConnected }),
}));

const mockRequestPermission =
  requestNotificationPermission as jest.MockedFunction<
    typeof requestNotificationPermission
  >;
const mockSetNotificationsEnabled =
  setNotificationsEnabled as jest.MockedFunction<
    typeof setNotificationsEnabled
  >;
const mockSetRestTimerEnabled =
  setRestTimerNotificationsEnabled as jest.MockedFunction<
    typeof setRestTimerNotificationsEnabled
  >;
const mockMaybePrompt =
  maybePromptForExactAlarmPermission as jest.MockedFunction<
    typeof maybePromptForExactAlarmPermission
  >;

const route = { params: {} } as never;

function renderScreen() {
  return render(
    <NotificationSettingsScreen navigation={mockNavigation} route={route} />
  );
}

// Switch order with everything enabled and the banner mocked out:
// [Allow Notifications, Rest Timer, Fasting Goals, Fasting Timer,
//  Medication Reminders, Repeat Reminders, Hide Medication Names]. Rows after index 0 disappear
// when the master toggle is off; medication sub-rows require the medication
// toggle. Indices below only address rows whose presence the test controls.
const MASTER_SWITCH_INDEX = 0;
const REST_TIMER_SWITCH_INDEX = 1;
const FASTING_SWITCH_INDEX = 2;
const MEDICATION_SWITCH_INDEX = 4;

describe('NotificationSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockRequestPermission.mockResolvedValue('granted');
    mockTimeSheetRenders.length = 0;
    mockFastingOn = true;
    mockMedicationsOn = true;
    mockOralCareOn = true;
    mockConnected = true;
  });

  it('hides category rows while the master toggle is off', () => {
    useAppPreferencesStore.setState({ notificationsEnabled: false });
    const { getAllByRole } = renderScreen();
    expect(getAllByRole('switch')).toHaveLength(1);
  });

  it('turning the master toggle on enables notifications and requests OS permission', async () => {
    useAppPreferencesStore.setState({ notificationsEnabled: false });
    const { getAllByRole } = renderScreen();

    fireEvent(getAllByRole('switch')[MASTER_SWITCH_INDEX], 'valueChange', true);

    await waitFor(() => {
      expect(mockSetNotificationsEnabled).toHaveBeenCalledWith(true);
    });
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });

  it('asks for OS permission before switching notifications on', async () => {
    // Reminders are rescheduled when the toggle changes; switched on before
    // permission is granted, that pass finds no permission and cancels them.
    useAppPreferencesStore.setState({ notificationsEnabled: false });
    const { getAllByRole } = renderScreen();

    fireEvent(getAllByRole('switch')[MASTER_SWITCH_INDEX], 'valueChange', true);

    await waitFor(() => {
      expect(mockSetNotificationsEnabled).toHaveBeenCalledWith(true);
    });
    expect(mockRequestPermission.mock.invocationCallOrder[0]).toBeLessThan(
      mockSetNotificationsEnabled.mock.invocationCallOrder[0]
    );
  });

  it('leaves notifications off when OS permission is denied', async () => {
    mockRequestPermission.mockResolvedValue('denied');
    useAppPreferencesStore.setState({ notificationsEnabled: false });
    const { getAllByRole } = renderScreen();

    fireEvent(getAllByRole('switch')[MASTER_SWITCH_INDEX], 'valueChange', true);

    await waitFor(() => {
      expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    });
    await act(async () => {});
    expect(mockSetNotificationsEnabled).not.toHaveBeenCalledWith(true);
  });

  it('turning the master toggle off skips the OS permission request', async () => {
    const { getAllByRole } = renderScreen();

    fireEvent(
      getAllByRole('switch')[MASTER_SWITCH_INDEX],
      'valueChange',
      false
    );

    await waitFor(() => {
      expect(mockSetNotificationsEnabled).toHaveBeenCalledWith(false);
    });
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  it('routes the rest-timer toggle through the service so pending pings are cancelled', () => {
    const { getAllByRole } = renderScreen();

    fireEvent(
      getAllByRole('switch')[REST_TIMER_SWITCH_INDEX],
      'valueChange',
      false
    );

    expect(mockSetRestTimerEnabled).toHaveBeenCalledWith(false);
  });

  it('flips the fasting-goal preference directly', () => {
    const { getAllByRole } = renderScreen();

    fireEvent(
      getAllByRole('switch')[FASTING_SWITCH_INDEX],
      'valueChange',
      false
    );

    expect(
      useAppPreferencesStore.getState().fastingGoalNotificationsEnabled
    ).toBe(false);
  });

  describe('medication reminders toggle', () => {
    it('enables the pref and prompts for exact alarms when permission is granted', async () => {
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      const { getAllByRole } = renderScreen();

      fireEvent(
        getAllByRole('switch')[MEDICATION_SWITCH_INDEX],
        'valueChange',
        true
      );

      await waitFor(() => {
        expect(
          useAppPreferencesStore.getState().medicationRemindersEnabled
        ).toBe(true);
      });
      expect(mockMaybePrompt).toHaveBeenCalledTimes(1);
    });

    it('leaves the pref off and skips the exact-alarm prompt when permission is not granted', async () => {
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      mockRequestPermission.mockResolvedValue('denied');
      const { getAllByRole } = renderScreen();

      fireEvent(
        getAllByRole('switch')[MEDICATION_SWITCH_INDEX],
        'valueChange',
        true
      );

      await waitFor(() => {
        expect(mockRequestPermission).toHaveBeenCalled();
      });
      expect(useAppPreferencesStore.getState().medicationRemindersEnabled).toBe(
        false
      );
      expect(mockMaybePrompt).not.toHaveBeenCalled();
    });

    it('disables the pref without requesting permission or prompting', async () => {
      const { getAllByRole } = renderScreen();

      fireEvent(
        getAllByRole('switch')[MEDICATION_SWITCH_INDEX],
        'valueChange',
        false
      );

      await waitFor(() => {
        expect(
          useAppPreferencesStore.getState().medicationRemindersEnabled
        ).toBe(false);
      });
      expect(mockRequestPermission).not.toHaveBeenCalled();
      expect(mockMaybePrompt).not.toHaveBeenCalled();
    });
  });

  describe('while Medications is turned off in Features', () => {
    const reminderSettings = {
      medicationRemindersEnabled: true,
      medicationReminderRepeats: true,
      medicationReminderHideNames: true,
      medicationReminderConsolidate: true,
      medicationReminderSnoozeMinutes: 60,
    } as const;

    it('leaves out the Medications group and says so once', () => {
      mockMedicationsOn = false;
      const { queryByText, getAllByText, getByText } = renderScreen();

      expect(queryByText('Medication Reminders')).toBeNull();
      expect(queryByText('Medications')).toBeNull();
      expect(getAllByText('Some features are turned off')).toHaveLength(1);
      expect(getByText('Water Reminders')).toBeTruthy();
    });

    it('keeps the reminder settings, and shows them again when it is back on', () => {
      useAppPreferencesStore.setState(reminderSettings);
      mockMedicationsOn = false;
      const view = renderScreen();

      expect(view.queryByLabelText('Medication Reminders')).toBeNull();
      expect(useAppPreferencesStore.getState()).toMatchObject(reminderSettings);

      mockMedicationsOn = true;
      view.rerender(
        <NotificationSettingsScreen navigation={mockNavigation} route={route} />
      );
      expect(view.getByLabelText('Medication Reminders').props.value).toBe(
        true
      );
      expect(view.getByLabelText('Repeat Reminders').props.value).toBe(true);
      expect(view.queryByTestId('features-off-notice')).toBeNull();
      expect(useAppPreferencesStore.getState()).toMatchObject(reminderSettings);
    });

    it('opens Features from the line while connected', () => {
      mockMedicationsOn = false;
      const { getByTestId } = renderScreen();

      fireEvent.press(getByTestId('features-off-manage'));
      expect(mockNavigate).toHaveBeenCalledWith('FeatureSettings');
    });

    it('offers no way to Features while offline', () => {
      mockMedicationsOn = false;
      mockConnected = false;
      const { getByTestId, queryByTestId } = renderScreen();

      expect(getByTestId('features-off-notice')).toBeTruthy();
      expect(queryByTestId('features-off-manage')).toBeNull();
    });

    it('says nothing while notifications are off', () => {
      mockMedicationsOn = false;
      const { getByTestId, queryByTestId } = renderScreen();
      expect(getByTestId('features-off-notice')).toBeTruthy();

      act(() => {
        useAppPreferencesStore.setState({ notificationsEnabled: false });
      });
      expect(queryByTestId('features-off-notice')).toBeNull();
    });
  });

  describe('while Fasting is turned off in Features', () => {
    it('leaves out the Fasting Goals row and says so once, after the Alerts group', () => {
      mockFastingOn = false;
      const { queryByText, queryByLabelText, getByText, getAllByText, toJSON } =
        renderScreen();

      expect(queryByText('Fasting Goals')).toBeNull();
      expect(queryByLabelText('Fasting Goals')).toBeNull();
      // The Alerts group stays, for the rest timer.
      expect(getByText('Alerts')).toBeTruthy();
      expect(getByText('Rest Timer')).toBeTruthy();
      expect(getAllByText('Some features are turned off')).toHaveLength(1);
      const text = JSON.stringify(toJSON());
      const notice = text.indexOf('Some features are turned off');
      expect(text.indexOf('Rest Timer')).toBeLessThan(notice);
      expect(notice).toBeLessThan(text.indexOf('Medication Reminders'));
    });

    it('says so once, in the same place, when Medications and Oral care are off too', () => {
      mockFastingOn = false;
      mockMedicationsOn = false;
      mockOralCareOn = false;
      const { queryByText, getAllByText, toJSON } = renderScreen();

      expect(queryByText('Fasting Goals')).toBeNull();
      expect(queryByText('Medication Reminders')).toBeNull();
      expect(queryByText('Brushing reminders')).toBeNull();
      expect(getAllByText('Some features are turned off')).toHaveLength(1);
      const text = JSON.stringify(toJSON());
      const notice = text.indexOf('Some features are turned off');
      expect(text.indexOf('Rest Timer')).toBeLessThan(notice);
      expect(notice).toBeLessThan(text.indexOf('Water Reminders'));
    });

    it('keeps the preference, and shows the row as it was once it is back on', () => {
      useAppPreferencesStore.setState({
        fastingGoalNotificationsEnabled: false,
      });
      mockFastingOn = false;
      const view = renderScreen();

      expect(view.queryByLabelText('Fasting Goals')).toBeNull();
      expect(
        useAppPreferencesStore.getState().fastingGoalNotificationsEnabled
      ).toBe(false);

      mockFastingOn = true;
      view.rerender(
        <NotificationSettingsScreen navigation={mockNavigation} route={route} />
      );
      expect(view.getByLabelText('Fasting Goals').props.value).toBe(false);
      expect(view.queryByTestId('features-off-notice')).toBeNull();
      expect(
        useAppPreferencesStore.getState().fastingGoalNotificationsEnabled
      ).toBe(false);
    });

    it('opens Features from the line while connected, and offers no way there offline', () => {
      mockFastingOn = false;
      const view = renderScreen();
      fireEvent.press(view.getByTestId('features-off-manage'));
      expect(mockNavigate).toHaveBeenCalledWith('FeatureSettings');

      mockConnected = false;
      view.rerender(
        <NotificationSettingsScreen navigation={mockNavigation} route={route} />
      );
      expect(view.getByTestId('features-off-notice')).toBeTruthy();
      expect(view.queryByTestId('features-off-manage')).toBeNull();
    });

    it('says nothing while notifications are off', () => {
      mockFastingOn = false;
      useAppPreferencesStore.setState({ notificationsEnabled: false });
      const { queryByTestId } = renderScreen();
      expect(queryByTestId('features-off-notice')).toBeNull();
    });
  });

  describe('while Oral care is turned off in Features', () => {
    const reminderSettings = {
      oralCareRemindersEnabled: true,
      oralCareReminderTimes: ['07:30', '22:00'],
    };

    it('leaves out the Oral care group and says so once, in its place', () => {
      useAppPreferencesStore.setState(reminderSettings);
      mockOralCareOn = false;
      const { queryByText, getAllByText, getByText, toJSON } = renderScreen();

      expect(queryByText('Brushing reminders')).toBeNull();
      expect(getAllByText('Some features are turned off')).toHaveLength(1);
      expect(getByText('Medication Reminders')).toBeTruthy();
      // The line sits where the group was, after Medications.
      const text = JSON.stringify(toJSON());
      expect(text.indexOf('Medication Reminders')).toBeLessThan(
        text.indexOf('Some features are turned off')
      );
      expect(useAppPreferencesStore.getState()).toMatchObject(reminderSettings);
    });

    it('says so once when Medications is off too, in Medications’ place', () => {
      mockOralCareOn = false;
      mockMedicationsOn = false;
      const { queryByText, getAllByText, toJSON } = renderScreen();

      expect(queryByText('Brushing reminders')).toBeNull();
      expect(queryByText('Medication Reminders')).toBeNull();
      expect(getAllByText('Some features are turned off')).toHaveLength(1);
      const text = JSON.stringify(toJSON());
      expect(text.indexOf('Some features are turned off')).toBeLessThan(
        text.indexOf('Mood check-ins')
      );
    });

    it('shows the reminder settings as they were once it is back on', () => {
      useAppPreferencesStore.setState(reminderSettings);
      mockOralCareOn = false;
      const view = renderScreen();
      expect(view.queryByLabelText('Brushing reminders')).toBeNull();

      mockOralCareOn = true;
      view.rerender(
        <NotificationSettingsScreen navigation={mockNavigation} route={route} />
      );
      expect(view.getByLabelText('Brushing reminders').props.value).toBe(true);
      expect(view.queryByTestId('features-off-notice')).toBeNull();
      expect(useAppPreferencesStore.getState()).toMatchObject(reminderSettings);
    });
  });

  describe('water reminders', () => {
    // Found by label rather than index so the Hydration group's position
    // cannot shift it, and via role so the row's own label cannot collide.
    function waterSwitch(
      getAllByRole: ReturnType<typeof renderScreen>['getAllByRole']
    ) {
      const match = getAllByRole('switch').find(
        (element) => element.props.accessibilityLabel === 'Water Reminders'
      );
      if (!match) throw new Error('Water Reminders switch not rendered');
      return match;
    }

    it('hides the reminder options until water reminders are on', () => {
      const { queryByText } = renderScreen();
      expect(queryByText('Remind After')).toBeNull();
      expect(queryByText('Start Time')).toBeNull();
    });

    it('turns reminders on only after permission is granted', async () => {
      const { getAllByRole } = renderScreen();

      fireEvent(waterSwitch(getAllByRole), 'valueChange', true);

      await waitFor(() => {
        expect(useAppPreferencesStore.getState().waterReminderEnabled).toBe(
          true
        );
      });
      expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    });

    it('leaves reminders off when permission is not granted', async () => {
      mockRequestPermission.mockResolvedValue('denied');
      const { getAllByRole } = renderScreen();

      fireEvent(waterSwitch(getAllByRole), 'valueChange', true);

      await waitFor(() => {
        expect(mockRequestPermission).toHaveBeenCalled();
      });
      expect(useAppPreferencesStore.getState().waterReminderEnabled).toBe(
        false
      );
    });

    it('turns reminders off without requesting permission', async () => {
      useAppPreferencesStore.setState({ waterReminderEnabled: true });
      const { getAllByRole } = renderScreen();

      fireEvent(waterSwitch(getAllByRole), 'valueChange', false);

      await waitFor(() => {
        expect(useAppPreferencesStore.getState().waterReminderEnabled).toBe(
          false
        );
      });
      expect(mockRequestPermission).not.toHaveBeenCalled();
    });

    it('selects the reminder interval', () => {
      useAppPreferencesStore.setState({ waterReminderEnabled: true });
      const { getByText } = renderScreen();

      fireEvent.press(getByText('3h'));

      expect(useAppPreferencesStore.getState().waterReminderIntervalHours).toBe(
        3
      );
    });

    it('saves a start time that stays before the end time', () => {
      useAppPreferencesStore.setState({ waterReminderEnabled: true });
      renderScreen();

      act(() => {
        latestTimeSheet('08:00').onSelectTime('07:00');
      });

      const state = useAppPreferencesStore.getState();
      expect(state.waterReminderWindowStart).toBe('07:00');
      expect(state.waterReminderWindowEnd).toBe('22:00');
    });

    it('rejects an end time that is not after the start time', () => {
      useAppPreferencesStore.setState({ waterReminderEnabled: true });
      renderScreen();

      act(() => {
        latestTimeSheet('22:00').onSelectTime('08:00');
      });

      expect(useAppPreferencesStore.getState().waterReminderWindowEnd).toBe(
        '22:00'
      );
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'End time must be after start time.',
        })
      );
    });
  });

  it('provides contextual accessibility labels for notification switches', () => {
    const { getAllByRole } = renderScreen();
    const switches = getAllByRole('switch');

    expect(switches[0].props.accessibilityLabel).toBe('Allow Notifications');
    expect(switches[1].props.accessibilityLabel).toBe('Rest Timer');
    expect(switches[2].props.accessibilityLabel).toBe('Fasting Goals');
    expect(switches[3].props.accessibilityLabel).toBe('Fasting Timer');
    expect(switches[4].props.accessibilityLabel).toBe('Medication Reminders');
  });

  describe('mood check-in reminders', () => {
    function checkinSwitch(
      getAllByRole: ReturnType<typeof renderScreen>['getAllByRole']
    ) {
      const match = getAllByRole('switch').find(
        (element) => element.props.accessibilityLabel === 'Check-in reminders'
      );
      if (!match) throw new Error('Check-in reminders switch not rendered');
      return match;
    }

    it('is hidden while the master toggle is off', () => {
      useAppPreferencesStore.setState({ notificationsEnabled: false });
      const { queryByText } = renderScreen();
      expect(queryByText('Check-in reminders')).toBeNull();
    });

    it('turns reminders on only after permission is granted', async () => {
      const { getAllByRole } = renderScreen();

      fireEvent(checkinSwitch(getAllByRole), 'valueChange', true);

      await waitFor(() => {
        expect(useAppPreferencesStore.getState().checkinRemindersEnabled).toBe(
          true
        );
      });
      expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    });

    it('leaves reminders off when permission is denied', async () => {
      mockRequestPermission.mockResolvedValue('denied');
      const { getAllByRole } = renderScreen();

      fireEvent(checkinSwitch(getAllByRole), 'valueChange', true);

      await waitFor(() => {
        expect(mockRequestPermission).toHaveBeenCalled();
      });
      expect(useAppPreferencesStore.getState().checkinRemindersEnabled).toBe(
        false
      );
    });

    it('marks the reminder offer as shown when reminders are turned on', async () => {
      const { getAllByRole } = renderScreen();
      fireEvent(checkinSwitch(getAllByRole), 'valueChange', true);
      await waitFor(() =>
        expect(markCheckinReminderOfferShown).toHaveBeenCalled()
      );
    });

    it('marks the reminder offer as shown when reminders are turned off', async () => {
      useAppPreferencesStore.setState({ checkinRemindersEnabled: true });
      const { getAllByRole } = renderScreen();
      fireEvent(checkinSwitch(getAllByRole), 'valueChange', false);
      await waitFor(() =>
        expect(markCheckinReminderOfferShown).toHaveBeenCalled()
      );
    });

    it('reads the time in each reminder row label', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['08:00', '20:30'],
      });
      const { getByLabelText } = renderScreen();
      expect(getByLabelText('Reminder 1, 08:00')).toBeTruthy();
      expect(getByLabelText('Reminder 2, 20:30')).toBeTruthy();
    });

    it('exposes removal as an accessibility action on the row', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['08:00', '12:00', '20:30'],
      });
      const { getByLabelText } = renderScreen();
      const row = getByLabelText('Reminder 2, 12:00');
      expect(row.props.accessibilityActions).toEqual([
        { name: 'remove', label: 'Remove reminder 2' },
      ]);
      fireEvent(row, 'accessibilityAction', {
        nativeEvent: { actionName: 'remove' },
      });
      expect(useAppPreferencesStore.getState().checkinReminderTimes).toEqual([
        '08:00',
        '20:30',
      ]);
    });

    it('turns reminders off without requesting permission', async () => {
      useAppPreferencesStore.setState({ checkinRemindersEnabled: true });
      const { getAllByRole } = renderScreen();

      fireEvent(checkinSwitch(getAllByRole), 'valueChange', false);

      await waitFor(() => {
        expect(useAppPreferencesStore.getState().checkinRemindersEnabled).toBe(
          false
        );
      });
      expect(mockRequestPermission).not.toHaveBeenCalled();
    });

    it('hides the time rows until reminders are on', () => {
      const { queryByText } = renderScreen();
      expect(queryByText('Reminder 1')).toBeNull();
      expect(queryByText('Add reminder')).toBeNull();
    });

    it('renders one row per reminder time', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['08:00', '12:00', '20:30'],
      });
      const { getByText, queryByText } = renderScreen();
      expect(getByText('Reminder 1')).toBeTruthy();
      expect(getByText('Reminder 2')).toBeTruthy();
      expect(getByText('Reminder 3')).toBeTruthy();
      expect(queryByText('Reminder 4')).toBeNull();
      expect(getByText('08:00')).toBeTruthy();
      expect(getByText('20:30')).toBeTruthy();
    });

    it('hides the remove control when only one time exists', () => {
      useAppPreferencesStore.setState({ checkinRemindersEnabled: true });
      const { queryByLabelText } = renderScreen();
      expect(queryByLabelText('Remove reminder 1')).toBeNull();
    });

    it('removes a reminder time', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['08:00', '12:00', '20:30'],
      });
      const { getByLabelText } = renderScreen();

      fireEvent.press(getByLabelText('Remove reminder 2'));

      expect(useAppPreferencesStore.getState().checkinReminderTimes).toEqual([
        '08:00',
        '20:30',
      ]);
    });

    it('adds a reminder at noon', () => {
      useAppPreferencesStore.setState({ checkinRemindersEnabled: true });
      const { getByText } = renderScreen();

      fireEvent.press(getByText('Add reminder'));

      expect(useAppPreferencesStore.getState().checkinReminderTimes).toEqual([
        '12:00',
        '20:30',
      ]);
    });

    it('picks the next free hour when noon is taken', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['12:00', '20:30'],
      });
      const { getByText } = renderScreen();

      fireEvent.press(getByText('Add reminder'));

      expect(useAppPreferencesStore.getState().checkinReminderTimes).toEqual([
        '12:00',
        '13:00',
        '20:30',
      ]);
    });

    it('hides the add row at the maximum of five reminders', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['08:00', '10:00', '12:00', '15:00', '20:30'],
      });
      const { queryByText } = renderScreen();
      expect(queryByText('Add reminder')).toBeNull();
    });

    it('replaces the edited time and keeps the list sorted', () => {
      useAppPreferencesStore.setState({
        checkinRemindersEnabled: true,
        checkinReminderTimes: ['09:15', '20:30'],
      });
      const { getByText } = renderScreen();

      fireEvent.press(getByText('Reminder 1'));
      act(() => {
        latestTimeSheet('09:15').onSelectTime('21:15');
      });

      expect(useAppPreferencesStore.getState().checkinReminderTimes).toEqual([
        '20:30',
        '21:15',
      ]);
    });
  });
});
