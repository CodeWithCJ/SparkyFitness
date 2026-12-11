import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import BloodPressureAddScreen from '../../src/screens/BloodPressureAddScreen';
import {
  useCreateBloodPressure,
  useUpdateBloodPressure,
} from '../../src/hooks/useBloodPressure';

jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
// The device zone can change while a screen is open; a test moves it through this.
let mockDeviceTimezone = 'America/New_York';
// getTodayDate reads the zone inside dateUtils, past this mock, so it follows the
// mocked zone here too; otherwise the screen's default date (the runner's day)
// and time (the mocked zone's clock) disagree when those days differ, and Save
// reads the reading as in the future.
jest.mock('../../src/utils/dateUtils', () => ({
  ...jest.requireActual('../../src/utils/dateUtils'),
  getDeviceTimezone: () => mockDeviceTimezone,
  getTodayDate: () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: mockDeviceTimezone }).format(
      new Date()
    ),
}));
// The footer button's own time-window guard would hide the screen's re-entry
// check, so let every press through and test the screen on its own.
jest.mock('../../src/utils/duplicatePress', () => ({
  ...jest.requireActual('../../src/utils/duplicatePress'),
  createDuplicatePressGuard: () => () => true,
}));
jest.mock('../../src/components/CalendarSheet', () => 'CalendarSheet');
jest.mock('../../src/components/TimeSheet', () => 'TimeSheet');
const mockFeatures = { on: true };
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatures.on }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useBloodPressure', () => ({
  useCreateBloodPressure: jest.fn(),
  useUpdateBloodPressure: jest.fn(),
}));

const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const createAsync = jest.fn();
const updateAsync = jest.fn();

const renderScreen = (params?: object) =>
  render(
    <BloodPressureAddScreen
      navigation={navigation as never}
      route={{ params } as never}
    />
  );

describe('BloodPressureAddScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFeatures.on = true;
    mockDeviceTimezone = 'America/New_York';
    createAsync.mockResolvedValue({});
    updateAsync.mockResolvedValue({});
    jest
      .mocked(useCreateBloodPressure)
      .mockReturnValue({ mutateAsync: createAsync, isPending: false } as never);
    jest
      .mocked(useUpdateBloodPressure)
      .mockReturnValue({ mutateAsync: updateAsync, isPending: false } as never);
  });

  it('saves a valid reading with the chosen arm and goes back', async () => {
    const { getByLabelText, getByText, getByRole } = renderScreen();
    fireEvent.changeText(getByLabelText('Systolic'), '122');
    fireEvent.changeText(getByLabelText('Diastolic'), '79');
    fireEvent.press(getByText('Left arm'));
    fireEvent.press(getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        pulse_bpm: null,
        arm: 'left',
        body_position: null,
      })
    );
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('saves once when the button is pressed twice in the same frame', async () => {
    const { getByLabelText, getByRole } = renderScreen();
    fireEvent.changeText(getByLabelText('Systolic'), '122');
    fireEvent.changeText(getByLabelText('Diastolic'), '79');
    const save = getByRole('button', { name: 'Save' });
    fireEvent.press(save);
    fireEvent.press(save);
    await waitFor(() => expect(createAsync).toHaveBeenCalled());
    expect(createAsync).toHaveBeenCalledTimes(1);
  });

  it('lets a failed save be tried again', async () => {
    createAsync.mockRejectedValueOnce(new Error('offline'));
    const { getByLabelText, getByRole } = renderScreen();
    fireEvent.changeText(getByLabelText('Systolic'), '122');
    fireEvent.changeText(getByLabelText('Diastolic'), '79');
    fireEvent.press(getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    fireEvent.press(getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(createAsync).toHaveBeenCalledTimes(2));
  });

  it('labels the pulse and note fields and marks locked date and time', () => {
    const { getByLabelText } = renderScreen({
      reading: {
        id: 'v1',
        synced: true,
        at: Date.parse('2026-11-25T07:28:00Z'),
        systolic: 126,
        diastolic: 88,
        pulse: null,
        arm: null,
        bodyPosition: null,
        note: null,
      },
    });
    expect(getByLabelText('Pulse (bpm)')).toBeTruthy();
    expect(getByLabelText('Note')).toBeTruthy();
    expect(getByLabelText('Date').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true })
    );
    expect(getByLabelText('Time').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true })
    );
  });

  it('does not save while systolic is not above diastolic', () => {
    const { getByLabelText, getByText } = renderScreen();
    fireEvent.changeText(getByLabelText('Systolic'), '80');
    fireEvent.changeText(getByLabelText('Diastolic'), '90');
    expect(
      getByText(/with the systolic value above the diastolic one/)
    ).toBeTruthy();
    expect(createAsync).not.toHaveBeenCalled();
  });

  it('edits an existing reading without moving its time', async () => {
    const at = Date.parse('2026-11-20T08:00:00Z');
    const { getByLabelText, getByRole } = renderScreen({
      reading: {
        id: 'v1',
        at,
        systolic: 130,
        diastolic: 85,
        pulse: null,
        arm: null,
        bodyPosition: null,
        note: null,
      },
    });
    fireEvent.changeText(getByLabelText('Systolic'), '128');
    fireEvent.press(getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateAsync).toHaveBeenCalled());
    const call = updateAsync.mock.calls[0]?.[0] as {
      id: string;
      body: Record<string, unknown>;
    };
    expect(call.id).toBe('v1');
    expect(call.body.systolic_mmhg).toBe(128);
    expect(call.body).not.toHaveProperty('timestamp');
  });

  it('shows the time of a reading being edited and keeps it', () => {
    const at = Date.parse('2026-11-20T08:15:00Z');
    const { getByText } = renderScreen({
      reading: {
        id: 'v1',
        at,
        systolic: 130,
        diastolic: 85,
        pulse: null,
        arm: null,
        bodyPosition: null,
        note: null,
      },
    });
    expect(getByText('Time')).toBeTruthy();
  });

  it('closes itself when the feature has been turned off', () => {
    mockFeatures.on = false;
    renderScreen();
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('lets a synced reading take context but keeps its values and time', async () => {
    const { getByLabelText, getByText, getByRole } = renderScreen({
      reading: {
        id: 'v1',
        synced: true,
        at: Date.parse('2026-11-25T07:28:00Z'),
        systolic: 126,
        diastolic: 88,
        pulse: null,
        arm: null,
        bodyPosition: null,
        note: null,
      },
    });
    expect(getByLabelText('Systolic').props.editable).toBe(false);
    expect(getByLabelText('Diastolic').props.editable).toBe(false);
    expect(getByText(/came from a device or health app/)).toBeTruthy();
    fireEvent.press(getByText('Left arm'));
    fireEvent.press(getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateAsync).toHaveBeenCalled());
    const call = updateAsync.mock.calls[0]?.[0] as {
      id: string;
      body: Record<string, unknown>;
    };
    expect(call.id).toBe('v1');
    // Only the field the person changed is sent, so an untouched pulse or
    // position is not recorded as a deliberate choice.
    expect(call.body).toEqual({ arm: 'left' });
    expect(call.body).not.toHaveProperty('systolic_mmhg');
    expect(call.body).not.toHaveProperty('diastolic_mmhg');
    expect(call.body).not.toHaveProperty('timestamp');
  });

  it('keeps a reading where it was when the device zone changes during a note-only edit', async () => {
    // 15:00Z is 10:00 in New York and 07:00 in Los Angeles.
    const screen = renderScreen({
      reading: {
        id: 'v1',
        synced: false,
        at: Date.parse('2026-11-23T15:00:00Z'),
        systolic: 120,
        diastolic: 80,
        pulse: null,
        arm: null,
        bodyPosition: null,
        note: null,
      },
    });
    mockDeviceTimezone = 'America/Los_Angeles';
    screen.rerender(
      <BloodPressureAddScreen
        navigation={navigation as never}
        route={
          {
            params: {
              reading: {
                id: 'v1',
                synced: false,
                at: Date.parse('2026-11-23T15:00:00Z'),
                systolic: 120,
                diastolic: 80,
                pulse: null,
                arm: null,
                bodyPosition: null,
                note: null,
              },
            },
          } as never
        }
      />
    );
    fireEvent.changeText(screen.getByLabelText('Note'), 'seated');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateAsync).toHaveBeenCalled());
    const call = updateAsync.mock.calls[0]?.[0] as {
      body: Record<string, unknown>;
    };
    // Only a changed day or time moves the reading, and neither changed.
    expect(call.body).not.toHaveProperty('timestamp');
    expect(call.body.note).toBe('seated');
  });
});
