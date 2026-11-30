import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import type { VitalsEntries } from '@workspace/shared';
import * as bpApi from '@/api/CheckIn/bloodPressureService';
import { BloodPressureSection } from '@/pages/CheckIn/BloodPressureSection';
import { wrapper } from '../Labs/labsTestKit';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/CheckIn/bloodPressureService');
// The real field is a multi-part control; a plain input lets a test clear it.
jest.mock('@/components/ui/TimeInput', () => ({
  TimeInput: ({
    value,
    onChange,
    disabled,
    'aria-labelledby': labelledBy,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    disabled?: boolean;
    'aria-labelledby'?: string;
  }) => (
    <input
      aria-labelledby={labelledBy}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    formatTime: () => '8:00 AM',
  }),
}));
const activeUser = { isActingOnBehalf: false };
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => activeUser,
}));
jest.mock('recharts', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    ResponsiveContainer: Passthrough,
    LineChart: Passthrough,
    Line: () => null,
    CartesianGrid: () => null,
    ReferenceLine: () => null,
    Legend: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
  };
});

const api = jest.mocked(bpApi);

const row = (over: Partial<VitalsEntries> = {}): VitalsEntries => ({
  id: 'v1',
  user_id: 'u1',
  entry_date: '2026-11-24',
  timestamp: new Date('2026-11-24T08:00:00.000Z'),
  systolic_mmhg: 138,
  diastolic_mmhg: 86,
  blood_glucose_mgdl: null,
  body_temperature_celsius: null,
  pulse_bpm: 64,
  meal_context: null,
  source_provider: 'manual',
  device_name: null,
  external_id: null,
  created_at: null,
  updated_at: null,
  ...over,
});

const renderSection = (selectedDate = '2026-11-24') => {
  const { Wrapper } = wrapper();
  return render(<BloodPressureSection selectedDate={selectedDate} />, {
    wrapper: Wrapper,
  });
};

const fill = (systolic: string, diastolic: string) => {
  fireEvent.change(screen.getByLabelText('Systolic'), {
    target: { value: systolic },
  });
  fireEvent.change(screen.getByLabelText('Diastolic'), {
    target: { value: diastolic },
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  activeUser.isActingOnBehalf = false;
  api.fetchVitals.mockResolvedValue([
    row(),
    // A glucose-only row must not show up as a blood pressure reading.
    row({
      id: 'v2',
      systolic_mmhg: null,
      diastolic_mmhg: null,
      blood_glucose_mgdl: 95,
    }),
  ]);
  api.createBloodPressure.mockResolvedValue(row());
});

const updateBp = jest.mocked(bpApi.updateBloodPressure);

describe('BloodPressureSection', () => {
  it('lists blood pressure readings with their category', async () => {
    renderSection();
    expect((await screen.findAllByText('138/86')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Stage 1').length).toBeGreaterThan(0);
    expect(screen.queryByText('95/null')).not.toBeInTheDocument();
  });

  it('keeps Save disabled until systolic is above diastolic, then saves', async () => {
    renderSection();
    await screen.findAllByText('138/86');
    const save = screen.getByRole('button', { name: 'Save reading' });
    fireEvent.change(screen.getByLabelText('Systolic'), {
      target: { value: '80' },
    });
    fireEvent.change(screen.getByLabelText('Diastolic'), {
      target: { value: '90' },
    });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Systolic'), {
      target: { value: '122' },
    });
    fireEvent.change(screen.getByLabelText('Diastolic'), {
      target: { value: '79' },
    });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(api.createBloodPressure).toHaveBeenCalledWith(
        expect.objectContaining({
          systolic_mmhg: 122,
          diastolic_mmhg: 79,
          pulse_bpm: null,
          arm: null,
          body_position: null,
        })
      )
    );
  });

  it('does not offer logging while acting on behalf of someone', async () => {
    activeUser.isActingOnBehalf = true;
    renderSection();
    expect(
      await screen.findByText(
        'Readings can only be logged on your own account.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save reading' })
    ).not.toBeInTheDocument();
  });

  it('keeps the edited reading on its own day, not the selected one', async () => {
    api.fetchVitals.mockResolvedValue([
      row({
        id: 'old',
        timestamp: new Date('2026-11-20T08:00:00.000Z'),
        entry_date: '2026-11-20',
      }),
    ]);
    updateBp.mockResolvedValue(row());
    renderSection();
    await screen.findAllByText('138/86');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    fireEvent.change(screen.getByLabelText('Pulse (bpm)'), {
      target: { value: '70' },
    });
    fireEvent.change(screen.getByLabelText('Time'), {
      target: { value: '09:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateBp).toHaveBeenCalled());
    const body = updateBp.mock.calls[0]?.[1];
    // The selected day is 2026-11-24; the reading belongs to the 20th.
    expect(body?.timestamp?.startsWith('2026-11-20')).toBe(true);
    expect(body?.pulse_bpm).toBe(70);
  });

  it('does not resend the time when only another field of a manual reading changes', async () => {
    api.fetchVitals.mockResolvedValue([row({ id: 'manual-1' })]);
    updateBp.mockResolvedValue(row());
    renderSection();
    await screen.findAllByText('138/86');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: 'seated' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateBp).toHaveBeenCalled());
    const body = updateBp.mock.calls[0]?.[1];
    // Whole minutes only: an unchanged time must not be written back, or the
    // seconds a reading was logged with are lost.
    expect(body).not.toHaveProperty('timestamp');
    expect(body?.note).toBe('seated');
  });

  describe('the time a new reading starts at', () => {
    // Only Date is faked: timers stay real so waitFor and findBy still work.
    beforeEach(() => {
      jest.useFakeTimers({
        now: new Date('2026-11-24T08:15:30.000Z'),
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'clearImmediate',
          'nextTick',
          'queueMicrotask',
        ],
      });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('is the current minute for today', async () => {
      renderSection('2026-11-24');
      await screen.findByText('Log a reading');
      expect(screen.getByLabelText('Time')).toHaveValue('08:15');
    });

    it('is noon for another day, never a time that could be in the future', async () => {
      renderSection('2026-11-20');
      await screen.findByText('Log a reading');
      expect(screen.getByLabelText('Time')).toHaveValue('12:00');
    });

    it('follows the selected day until the person sets a time', async () => {
      const { rerender } = renderSection('2026-11-20');
      await screen.findByText('Log a reading');
      rerender(<BloodPressureSection selectedDate="2026-11-24" />);
      expect(screen.getByLabelText('Time')).toHaveValue('08:15');
      fireEvent.change(screen.getByLabelText('Time'), {
        target: { value: '06:45' },
      });
      rerender(<BloodPressureSection selectedDate="2026-11-20" />);
      expect(screen.getByLabelText('Time')).toHaveValue('06:45');
    });
  });

  it('blocks a time in the future', async () => {
    renderSection('2099-01-01');
    await screen.findByText('Log a reading');
    fireEvent.change(screen.getByLabelText('Systolic'), {
      target: { value: '122' },
    });
    fireEvent.change(screen.getByLabelText('Diastolic'), {
      target: { value: '79' },
    });
    expect(screen.getByRole('button', { name: 'Save reading' })).toBeDisabled();
    expect(
      screen.getByText('The time cannot be in the future.')
    ).toBeInTheDocument();
  });

  it('lets a synced reading take a note but keeps its values and time', async () => {
    api.fetchVitals.mockResolvedValue([
      row({ id: 'sync', source_provider: 'healthkit' }),
    ]);
    updateBp.mockResolvedValue(row());
    renderSection();
    await screen.findAllByText('138/86');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    expect(screen.getByLabelText('Systolic')).toBeDisabled();
    expect(screen.getByLabelText('Diastolic')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: 'after coffee' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateBp).toHaveBeenCalled());
    const body = updateBp.mock.calls.at(-1)?.[1];
    expect(body).toEqual({ note: 'after coffee' });
    expect(body).not.toHaveProperty('systolic_mmhg');
    expect(body).not.toHaveProperty('diastolic_mmhg');
    expect(body).not.toHaveProperty('timestamp');
  });

  describe('review fixes', () => {
    it('sends nothing when a synced reading is saved unchanged', async () => {
      api.fetchVitals.mockResolvedValue([
        row({ id: 'sync', source_provider: 'healthkit' }),
      ]);
      renderSection();
      await screen.findAllByText('138/86');
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await Promise.resolve();
      expect(updateBp).not.toHaveBeenCalled();
    });

    it('names the Arm and Position selectors for assistive technology', async () => {
      renderSection();
      await screen.findAllByText('138/86');
      expect(screen.getByRole('combobox', { name: 'Arm' })).toBeInTheDocument();
      expect(
        screen.getByRole('combobox', { name: 'Position' })
      ).toBeInTheDocument();
    });

    it('translates the pulse together with its unit', async () => {
      renderSection();
      expect(await screen.findByText('64 bpm')).toBeInTheDocument();
    });

    it('does not submit, or throw, when the time is cleared', async () => {
      renderSection();
      await screen.findAllByText('138/86');
      fill('122', '79');
      fireEvent.change(screen.getByLabelText('Time'), {
        target: { value: '' },
      });
      expect(
        screen.getByRole('button', { name: 'Save reading' })
      ).toBeDisabled();
      // Submitting the form directly (Enter in a field) is refused too.
      fireEvent.submit(screen.getByRole('button', { name: 'Save reading' }));
      await Promise.resolve();
      expect(api.createBloodPressure).not.toHaveBeenCalled();
    });

    it('keeps a synced reading locked when the list it came from changes', async () => {
      api.fetchVitals.mockImplementation(async (start: string) =>
        start === '2026-10-26'
          ? [row({ id: 'sync', source_provider: 'healthkit' })]
          : []
      );
      updateBp.mockResolvedValue(row());
      const { rerender } = renderSection('2026-11-24');
      await screen.findAllByText('138/86');
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      expect(screen.getByLabelText('Systolic')).toBeDisabled();

      // A different range no longer lists the reading being edited.
      rerender(<BloodPressureSection selectedDate="2026-12-30" />);
      await waitFor(() =>
        expect(screen.queryByText('138/86')).not.toBeInTheDocument()
      );
      expect(screen.getByLabelText('Systolic')).toBeDisabled();

      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: 'kept locked' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateBp).toHaveBeenCalled());
      const body = updateBp.mock.calls.at(-1)?.[1];
      expect(body).toEqual(expect.objectContaining({ note: 'kept locked' }));
      expect(body).not.toHaveProperty('systolic_mmhg');
      expect(body).not.toHaveProperty('timestamp');
    });

    it('advances the synced edit baseline after a save, so a later clear is sent', async () => {
      api.fetchVitals.mockResolvedValue([
        row({ id: 'sync', source_provider: 'healthkit', note: null }),
      ]);
      let finishSave: (value: VitalsEntries) => void = () => undefined;
      updateBp.mockReturnValueOnce(
        new Promise<VitalsEntries>((resolve) => {
          finishSave = resolve;
        })
      );
      updateBp.mockResolvedValueOnce(row());
      renderSection();
      await screen.findAllByText('138/86');
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: 'A' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateBp).toHaveBeenCalledTimes(1));
      expect(updateBp.mock.calls[0]?.[1]).toEqual({ note: 'A' });

      // The note is cleared while the first save is still pending.
      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: '' },
      });
      await act(async () => {
        finishSave(row());
      });

      // Saving again sends the clear: the baseline moved to "A", not to the
      // empty note the edit started with.
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateBp).toHaveBeenCalledTimes(2));
      expect(updateBp.mock.calls[1]?.[1]).toEqual({ note: null });
    });

    it('keeps a newer draft when an earlier save completes', async () => {
      api.fetchVitals.mockResolvedValue([
        row({
          id: 'a',
          systolic_mmhg: 120,
          diastolic_mmhg: 80,
          timestamp: new Date('2026-11-24T07:00:00.000Z'),
        }),
        row({
          id: 'b',
          systolic_mmhg: 130,
          diastolic_mmhg: 85,
          timestamp: new Date('2026-11-24T08:00:00.000Z'),
        }),
      ]);
      let finishSave: (value: VitalsEntries) => void = () => undefined;
      updateBp.mockReturnValueOnce(
        new Promise<VitalsEntries>((resolve) => {
          finishSave = resolve;
        })
      );
      renderSection();
      await screen.findAllByText('130/85');

      // The list is newest first: b, then a. Save an edit of b ...
      const edits = screen.getAllByRole('button', { name: 'Edit' });
      fireEvent.click(edits[0]!);
      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: 'first' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateBp).toHaveBeenCalledTimes(1));

      // ... and pick another reading before that save finishes.
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]!);
      expect(screen.getByLabelText('Systolic')).toHaveValue('120');
      finishSave(row());

      await waitFor(() => expect(updateBp).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      // The finished save did not wipe the draft the person moved on to.
      expect(screen.getByLabelText('Systolic')).toHaveValue('120');
      expect(
        screen.getByRole('button', { name: 'Save changes' })
      ).toBeVisible();
    });

    it('still resets the form after a save with no change in between', async () => {
      api.createBloodPressure.mockResolvedValue(row());
      renderSection();
      await screen.findAllByText('138/86');
      fill('122', '79');
      fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));
      await waitFor(() => expect(api.createBloodPressure).toHaveBeenCalled());
      await waitFor(() =>
        expect(screen.getByLabelText('Systolic')).toHaveValue('')
      );
    });

    it('keeps the draft when the save fails', async () => {
      api.createBloodPressure.mockRejectedValue(new Error('offline'));
      renderSection();
      await screen.findAllByText('138/86');
      fill('122', '79');
      fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));
      await waitFor(() => expect(api.createBloodPressure).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.getByLabelText('Systolic')).toHaveValue('122');
      expect(screen.getByLabelText('Diastolic')).toHaveValue('79');
    });
  });
});
