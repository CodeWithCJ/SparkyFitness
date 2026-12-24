import { renderHook, waitFor, act } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { useLogDose } from '../../src/hooks/useMedications';
import {
  createEntry,
  updateEntry,
  deleteEntry,
} from '../../src/services/api/medicationsApi';
import type { DueDose } from '../../src/utils/medications';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import type { MedicationDetail, MedicationEntry } from '@workspace/shared';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/medicationsApi', () => ({
  listMedications: jest.fn(),
  getMedication: jest.fn(),
  listEntries: jest.fn(),
  createMedication: jest.fn(),
  updateMedication: jest.fn(),
  deleteMedication: jest.fn(),
  createEntry: jest.fn(),
  updateEntry: jest.fn(),
  deleteEntry: jest.fn(),
}));

jest.mock('../../src/utils/dateUtils', () => ({
  ...jest.requireActual('../../src/utils/dateUtils'),
  getDeviceTimezone: () => 'UTC',
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockCreateEntry = createEntry as jest.MockedFunction<typeof createEntry>;
const mockUpdateEntry = updateEntry as jest.MockedFunction<typeof updateEntry>;
const mockDeleteEntry = deleteEntry as jest.MockedFunction<typeof deleteEntry>;

const SELECTED_DATE = '2026-07-29';

function buildMedication(
  overrides: Partial<MedicationDetail> = {}
): MedicationDetail {
  return {
    id: 'med-1',
    user_id: 'user-1',
    name: 'Lisinopril',
    display_name: null,
    type_id: 'pill',
    route_id: null,
    strength_value: null,
    strength_unit: null,
    dose_amount: 1,
    dose_unit: 'tablet',
    reason_text: null,
    effectiveness_rating: null,
    color: null,
    icon: null,
    photo_path: null,
    is_active: true,
    is_quick: false,
    is_glp1: false,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-07-01T00:00:00Z',
    schedules: [],
    ...overrides,
  };
}

function buildDue(overrides: Partial<DueDose> = {}): DueDose {
  return {
    medication: buildMedication(),
    schedule: {
      id: 'sched-1',
      schedule_type_id: 'daily',
      time_of_day: '08:00',
    },
    ...overrides,
  };
}

function buildEntry(overrides: Partial<MedicationEntry> = {}): MedicationEntry {
  return {
    id: 'entry-1',
    medication_id: 'med-1',
    schedule_id: 'sched-1',
    user_id: 'user-1',
    status: 'taken',
    taken_at: '2026-07-29T09:05:00Z',
    scheduled_for: null,
    entry_date: SELECTED_DATE,
    med_name_snapshot: null,
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: '2026-07-29T09:05:00Z',
    updated_at: '2026-07-29T09:05:00Z',
    ...overrides,
  };
}

describe('useLogDose', () => {
  let queryClient: QueryClient;

  // The medication of `buildDue()`, with that one 08:00 slot.
  const oneSlot = [buildMedication({ schedules: [buildDue().schedule] })];

  const renderLogDose = (
    entries: MedicationEntry[] | undefined,
    medications: MedicationDetail[] = oneSlot
  ) =>
    renderHook(() => useLogDose(SELECTED_DATE, entries, medications), {
      wrapper: createQueryWrapper(queryClient),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient();
    mockCreateEntry.mockResolvedValue(buildEntry());
    mockUpdateEntry.mockResolvedValue(buildEntry());
    mockDeleteEntry.mockResolvedValue(undefined);
  });

  afterEach(() => {
    queryClient.clear();
  });

  test('take on an empty slot creates a taken entry with taken_at', async () => {
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logDose(buildDue(), 'taken');
    });

    await waitFor(() => {
      expect(mockCreateEntry).toHaveBeenCalledWith({
        medication_id: 'med-1',
        schedule_id: 'sched-1',
        status: 'taken',
        entry_date: SELECTED_DATE,
        taken_at: expect.any(String),
        client_id: expect.any(String),
      });
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'success',
      text1: 'Lisinopril taken',
    });
  });

  test('skip on an empty slot creates a skipped entry without taken_at', async () => {
    mockCreateEntry.mockResolvedValue(buildEntry({ status: 'skipped' }));
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logDose(buildDue(), 'skipped');
    });

    await waitFor(() => {
      expect(mockCreateEntry).toHaveBeenCalledWith({
        medication_id: 'med-1',
        schedule_id: 'sched-1',
        status: 'skipped',
        entry_date: SELECTED_DATE,
        taken_at: undefined,
        client_id: expect.any(String),
      });
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'info',
      text1: 'Lisinopril skipped',
    });
  });

  test('repeating take undoes the log by deleting the entry', async () => {
    const { result } = renderLogDose([buildEntry({ status: 'taken' })]);

    act(() => {
      result.current.logDose(buildDue(), 'taken');
    });

    await waitFor(() => {
      expect(mockDeleteEntry).toHaveBeenCalledWith('entry-1');
    });
    expect(mockCreateEntry).not.toHaveBeenCalled();
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'info',
      text1: 'Lisinopril unmarked',
    });
  });

  test('repeating skip undoes the log by deleting the entry', async () => {
    const { result } = renderLogDose([buildEntry({ status: 'skipped' })]);

    act(() => {
      result.current.logDose(buildDue(), 'skipped');
    });

    await waitFor(() => {
      expect(mockDeleteEntry).toHaveBeenCalledWith('entry-1');
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'info',
      text1: 'Lisinopril unskipped',
    });
  });

  test('an undo whose entry was already removed elsewhere stays silent', async () => {
    mockDeleteEntry.mockRejectedValue(
      Object.assign(new Error('gone'), { statusCode: 404 })
    );
    const { result } = renderLogDose([buildEntry({ status: 'taken' })]);

    await act(async () => {
      result.current.logDose(buildDue(), 'taken');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Another surface already removed the dose: the slot is unmarked, which
    // is the state this tap asked for. No error toast, and the lock has
    // released through the untouched finally.
    expect(mockDeleteEntry).toHaveBeenCalledTimes(1);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('toggleTaken on an entry already removed elsewhere stays silent', async () => {
    mockDeleteEntry.mockRejectedValue(
      Object.assign(new Error('gone'), { statusCode: 404 })
    );
    const { result } = renderLogDose([buildEntry({ status: 'taken' })]);

    await act(async () => {
      result.current.toggleTaken(buildDue());
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Same silent treatment as the undo path: the dose is already gone and
    // the slot already holds the state the tap asked for.
    expect(mockDeleteEntry).toHaveBeenCalledTimes(1);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('taking a skipped slot updates the entry status', async () => {
    const { result } = renderLogDose([buildEntry({ status: 'skipped' })]);

    act(() => {
      result.current.logDose(buildDue(), 'taken');
    });

    await waitFor(() => {
      expect(mockUpdateEntry).toHaveBeenCalledWith('entry-1', {
        schedule_id: 'sched-1',
        status: 'taken',
        taken_at: expect.any(String),
        expected_status: 'skipped',
        expected_entry_date: SELECTED_DATE,
        expected_schedule_id: 'sched-1',
      });
    });
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  test('taking a slot covered by a schedule-less entry re-attributes it', async () => {
    const { result } = renderLogDose([
      buildEntry({ schedule_id: null, status: 'skipped' }),
    ]);

    act(() => {
      result.current.logDose(buildDue(), 'taken');
    });

    await waitFor(() => {
      expect(mockUpdateEntry).toHaveBeenCalledWith('entry-1', {
        schedule_id: 'sched-1',
        status: 'taken',
        taken_at: expect.any(String),
        expected_status: 'skipped',
        expected_entry_date: SELECTED_DATE,
        expected_schedule_id: null,
      });
    });
    expect(mockCreateEntry).not.toHaveBeenCalled();
  });

  test('an evening tap creates its own entry beside a schedule-less morning one (#4036)', async () => {
    const evening = {
      id: 'sched-2',
      schedule_type_id: 'daily',
      time_of_day: '20:00',
    };
    const twoSlots = [
      buildMedication({ schedules: [buildDue().schedule, evening] }),
    ];
    const { result } = renderLogDose(
      [buildEntry({ schedule_id: null, taken_at: '2026-07-29T08:01:00Z' })],
      twoSlots
    );

    expect(result.current.entryForDue(buildDue())?.id).toBe('entry-1');
    expect(
      result.current.entryForDue(buildDue({ schedule: evening }))
    ).toBeUndefined();

    act(() => {
      result.current.logDose(buildDue({ schedule: evening }), 'taken');
    });

    await waitFor(() => {
      expect(mockCreateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ schedule_id: 'sched-2', status: 'taken' })
      );
    });
    expect(mockUpdateEntry).not.toHaveBeenCalled();
  });

  test('toggleTaken deletes an existing entry and takes an empty slot', async () => {
    const withEntry = renderLogDose([buildEntry({ status: 'skipped' })]);
    act(() => {
      withEntry.result.current.toggleTaken(buildDue());
    });
    await waitFor(() => {
      expect(mockDeleteEntry).toHaveBeenCalledWith('entry-1');
    });

    const withoutEntry = renderLogDose([]);
    act(() => {
      withoutEntry.result.current.toggleTaken(buildDue());
    });
    await waitFor(() => {
      expect(mockCreateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ schedule_id: 'sched-1', status: 'taken' })
      );
    });
  });

  test('logDosesBatch creates entries for every pending slot with one toast', async () => {
    const { result } = renderLogDose([]);
    const dues = [
      buildDue(),
      buildDue({
        medication: buildMedication({ id: 'med-2', name: 'Metformin' }),
        schedule: {
          id: 'sched-2',
          schedule_type_id: 'daily',
          time_of_day: '08:00',
        },
      }),
    ];

    let batchCount = 0;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(dues, 'taken');
    });
    expect(batchCount).toBe(2);
    expect(mockCreateEntry).toHaveBeenCalledTimes(2);
    expect(mockCreateEntry).toHaveBeenNthCalledWith(1, {
      medication_id: 'med-1',
      schedule_id: 'sched-1',
      status: 'taken',
      entry_date: SELECTED_DATE,
      taken_at: expect.any(String),
      client_id: expect.any(String),
    });
    expect(mockCreateEntry).toHaveBeenNthCalledWith(2, {
      medication_id: 'med-2',
      schedule_id: 'sched-2',
      status: 'taken',
      entry_date: SELECTED_DATE,
      taken_at: expect.any(String),
      client_id: expect.any(String),
    });
    expect(Toast.show).toHaveBeenCalledTimes(1);
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'success',
      text1: 'Marked 2 doses as taken',
    });
  });

  test('logDosesBatch skips slots that are already taken or skipped', async () => {
    const entries = [
      buildEntry({ status: 'taken' }),
      buildEntry({
        id: 'entry-2',
        medication_id: 'med-2',
        schedule_id: 'sched-2',
        status: 'skipped',
      }),
    ];
    const { result } = renderLogDose(entries);
    const dues = [
      buildDue(),
      buildDue({
        medication: buildMedication({ id: 'med-2', name: 'Metformin' }),
        schedule: {
          id: 'sched-2',
          schedule_type_id: 'daily',
          time_of_day: '08:00',
        },
      }),
    ];

    let batchCount = 0;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(dues, 'taken');
    });

    expect(batchCount).toBe(0);
    expect(mockCreateEntry).not.toHaveBeenCalled();
    expect(mockUpdateEntry).not.toHaveBeenCalled();
    expect(mockDeleteEntry).not.toHaveBeenCalled();
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('logDosesBatch re-attributes schedule-less entries and toasts the changed count', async () => {
    const entries = [
      buildEntry({ schedule_id: null, status: 'snoozed' }),
      buildEntry({
        id: 'entry-2',
        medication_id: 'med-2',
        schedule_id: 'sched-2',
        status: 'snoozed',
      }),
    ];
    const { result } = renderLogDose(entries);
    const dues = [
      buildDue(),
      buildDue({
        medication: buildMedication({ id: 'med-2', name: 'Metformin' }),
        schedule: {
          id: 'sched-2',
          schedule_type_id: 'daily',
          time_of_day: '08:00',
        },
      }),
    ];

    let batchCount = 0;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(dues, 'taken');
    });

    expect(batchCount).toBe(2);
    expect(mockUpdateEntry).toHaveBeenCalledTimes(2);
    expect(mockUpdateEntry).toHaveBeenCalledWith('entry-1', {
      schedule_id: 'sched-1',
      status: 'taken',
      taken_at: expect.any(String),
      expected_status: 'snoozed',
      expected_entry_date: SELECTED_DATE,
      expected_schedule_id: null,
    });
    expect(mockUpdateEntry).toHaveBeenCalledWith('entry-2', {
      schedule_id: 'sched-2',
      status: 'taken',
      taken_at: expect.any(String),
      expected_status: 'snoozed',
      expected_entry_date: SELECTED_DATE,
      expected_schedule_id: 'sched-2',
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'success',
      text1: 'Marked 2 doses as taken',
    });
  });

  test('logDosesBatch claims a schedule-less entry for one slot and creates a new entry for the rest', async () => {
    // One schedule-less entry matches every schedule of its medication. Two
    // pending slots of the same medication must not both PUT that one entry id:
    // the first slot claims it (update) and the second creates a fresh entry.
    const entries = [buildEntry({ schedule_id: null, status: 'snoozed' })];
    const { result } = renderLogDose(entries);
    const dues = [
      buildDue(),
      buildDue({
        schedule: {
          id: 'sched-2',
          schedule_type_id: 'daily',
          time_of_day: '20:00',
        },
      }),
    ];

    let batchCount = 0;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(dues, 'taken');
    });

    expect(batchCount).toBe(2);
    // Exactly one update: the single schedule-less entry is claimed once, never
    // written twice with two different schedule attributions.
    expect(mockUpdateEntry).toHaveBeenCalledTimes(1);
    expect(mockUpdateEntry).toHaveBeenCalledWith('entry-1', {
      schedule_id: 'sched-1',
      status: 'taken',
      taken_at: expect.any(String),
      expected_status: 'snoozed',
      expected_entry_date: SELECTED_DATE,
      expected_schedule_id: null,
    });
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);
    expect(mockCreateEntry).toHaveBeenCalledWith({
      medication_id: 'med-1',
      schedule_id: 'sched-2',
      status: 'taken',
      entry_date: SELECTED_DATE,
      taken_at: expect.any(String),
      client_id: expect.any(String),
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'success',
      text1: 'Marked 2 doses as taken',
    });
  });

  test('a failed batch surfaces a single error toast', async () => {
    mockCreateEntry.mockRejectedValue(new Error('offline'));
    const { result } = renderLogDose([]);
    const dues = [
      buildDue(),
      buildDue({
        medication: buildMedication({ id: 'med-2', name: 'Metformin' }),
        schedule: {
          id: 'sched-2',
          schedule_type_id: 'daily',
          time_of_day: '08:00',
        },
      }),
    ];

    act(() => {
      void result.current.logDosesBatch(dues, 'taken');
    });

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledTimes(1);
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to mark some doses as taken',
    });
  });

  test('logPrn creates a prn_taken entry with an undo toast', async () => {
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logPrn(buildMedication());
    });

    await waitFor(() => {
      expect(mockCreateEntry).toHaveBeenCalledWith({
        medication_id: 'med-1',
        status: 'prn_taken',
        entry_date: SELECTED_DATE,
        taken_at: expect.any(String),
        client_id: expect.any(String),
      });
    });
    expect(Toast.show).toHaveBeenCalledWith({
      type: 'success',
      text1: 'Lisinopril logged',
      text2: 'Tap to undo',
      props: { onPress: expect.any(Function) },
    });
  });

  const undoFromLastToast = () => {
    const showMock = Toast.show as unknown as jest.Mock;
    const [params] = showMock.mock.calls[showMock.mock.calls.length - 1];
    act(() => {
      params.props.onPress();
    });
  };

  test('tapping the PRN toast deletes the created entry', async () => {
    mockCreateEntry.mockResolvedValue(
      buildEntry({ id: 'prn-entry', schedule_id: null, status: 'prn_taken' })
    );
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logPrn(buildMedication());
    });
    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text2: 'Tap to undo' })
      );
    });

    undoFromLastToast();

    expect(Toast.hide).toHaveBeenCalled();
    await waitFor(() => {
      expect(mockDeleteEntry).toHaveBeenCalledWith('prn-entry');
    });
    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'info',
        text1: 'Lisinopril dose removed',
      });
    });
  });

  test('a failed PRN undo surfaces an error toast', async () => {
    mockDeleteEntry.mockRejectedValue(new Error('offline'));
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logPrn(buildMedication());
    });
    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text2: 'Tap to undo' })
      );
    });

    undoFromLastToast();

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Failed to remove Lisinopril dose',
      });
    });
  });

  test('a failed create surfaces an error toast', async () => {
    mockCreateEntry.mockRejectedValue(new Error('offline'));
    const { result } = renderLogDose([]);

    act(() => {
      result.current.logDose(buildDue(), 'taken');
    });

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Failed to log Lisinopril',
      });
    });
  });

  // --- Review fixes: serialization, preconditions, reconciliation ----------

  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  // One medication with two slots (08:00 and 09:00), both pending.
  const twoSlotMeds = [
    buildMedication({
      schedules: [
        { id: 'sched-1', schedule_type_id: 'daily', time_of_day: '08:00' },
        { id: 'sched-2', schedule_type_id: 'daily', time_of_day: '09:00' },
      ],
    }),
  ];
  const dueMorning = buildDue();
  const dueEvening = buildDue({
    schedule: {
      id: 'sched-2',
      schedule_type_id: 'daily',
      time_of_day: '09:00',
    },
  });

  test('logDosesBatch leaves a slot alone while an individual action writes it', async () => {
    const firstCreate = deferred<MedicationEntry>();
    let creates = 0;
    mockCreateEntry.mockImplementation(() => {
      creates += 1;
      return creates === 1
        ? firstCreate.promise
        : Promise.resolve(buildEntry());
    });
    const { result } = renderLogDose([], twoSlotMeds);

    await act(async () => {
      result.current.logDose(dueMorning, 'taken');
    });
    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });

    // The individual tap owns the morning slot: the batch writes only the
    // evening one instead of racing it to the same dose.
    expect(batchCount).toBe(1);
    expect(mockCreateEntry).toHaveBeenCalledTimes(2);
    expect(mockCreateEntry).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ schedule_id: 'sched-2' })
    );
    await act(async () => {
      firstCreate.resolve(buildEntry());
    });
  });

  test('an individual action is ignored while a batch writes the same slot', async () => {
    const gates = [deferred<MedicationEntry>(), deferred<MedicationEntry>()];
    let creates = 0;
    mockCreateEntry.mockImplementation(
      () => gates[creates++ % gates.length].promise
    );
    const { result } = renderLogDose([], twoSlotMeds);

    let batchPromise!: Promise<number>;
    act(() => {
      batchPromise = result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Both slots are locked by the batch (it owns the whole group while the
    // sequence runs): individual taps on them are dropped instead of
    // creating a second entry for the same dose. The serial sequence has
    // written the first dose so far.
    await act(async () => {
      result.current.logDose(dueMorning, 'taken');
      result.current.toggleTaken(dueEvening);
    });
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);

    gates.forEach((gate) => gate.resolve(buildEntry()));
    let batchCount = -1;
    await act(async () => {
      batchCount = await batchPromise;
    });
    expect(batchCount).toBe(2);
    expect(mockCreateEntry).toHaveBeenCalledTimes(2);
  });

  test('logDosesBatch states the status it observed as a write precondition', async () => {
    const entries = [
      buildEntry({
        id: 'entry-1',
        schedule_id: 'sched-1',
        status: 'snoozed',
        taken_at: null,
      }),
    ];
    const { result } = renderLogDose(entries, twoSlotMeds);

    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });

    expect(batchCount).toBe(2);
    // The update carries the snoozed status it saw, so the server can reject
    // the write instead of overwriting a decision recorded in between.
    expect(mockUpdateEntry).toHaveBeenCalledWith(
      'entry-1',
      expect.objectContaining({
        schedule_id: 'sched-1',
        status: 'taken',
        expected_status: 'snoozed',
      })
    );
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);
  });

  test('logDosesBatch counts a conflicted or vanished slot as unchanged, not failed', async () => {
    const entries = [
      buildEntry({
        id: 'entry-1',
        schedule_id: 'sched-1',
        status: 'snoozed',
        taken_at: null,
      }),
      buildEntry({
        id: 'entry-2',
        schedule_id: 'sched-2',
        status: 'snoozed',
        taken_at: null,
      }),
    ];
    mockUpdateEntry.mockImplementation(async (id: string) => {
      if (id === 'entry-1') {
        throw Object.assign(new Error('conflict'), { statusCode: 409 });
      }
      throw Object.assign(new Error('gone'), { statusCode: 404 });
    });
    const { result } = renderLogDose(entries, twoSlotMeds);

    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });

    // Neither stored decision was overwritten: the batch reports no change
    // and raises no error toast — the stored state simply stands.
    expect(batchCount).toBe(0);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('logDosesBatch does nothing while the entry snapshot is unknown', async () => {
    const { result } = renderLogDose(undefined);

    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch([dueMorning], 'taken');
    });

    // Unknown history is not "pending": the batch refuses to act on a guess.
    expect(batchCount).toBe(0);
    expect(mockCreateEntry).not.toHaveBeenCalled();
    expect(mockUpdateEntry).not.toHaveBeenCalled();
  });

  test('logDosesBatch reconciles the snapshot before resolving', async () => {
    const reconcile = deferred<void>();
    jest
      .spyOn(queryClient, 'invalidateQueries')
      .mockImplementation(() => reconcile.promise);
    const { result } = renderLogDose([], twoSlotMeds);

    let batchPromise!: Promise<number>;
    let settled = false;
    act(() => {
      batchPromise = result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
      void batchPromise.then(() => {
        settled = true;
      });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The writes landed but the batch has not resolved: the refetch that
    // reconciles committed writes must complete before the slots become
    // actionable again, or a retry could insert a second row for the slot.
    expect(settled).toBe(false);

    reconcile.resolve();
    let batchCount = -1;
    await act(async () => {
      batchCount = await batchPromise;
    });
    expect(settled).toBe(true);
    expect(batchCount).toBe(2);
  });

  test('the slot lock is shared across every mounted useLogDose instance', async () => {
    const gate = deferred<MedicationEntry>();
    mockCreateEntry.mockImplementation(() => gate.promise);
    const wrapper = createQueryWrapper(queryClient);
    const dashboard = renderHook(
      () => useLogDose(SELECTED_DATE, [], twoSlotMeds),
      { wrapper }
    );
    const adherence = renderHook(
      () => useLogDose(SELECTED_DATE, [], twoSlotMeds),
      { wrapper }
    );

    await act(async () => {
      dashboard.result.current.logDose(dueMorning, 'taken');
    });
    // The Adherence screen's instance sees the Dashboard's in-flight slot:
    // its tap on the same dose is dropped, not raced.
    await act(async () => {
      adherence.result.current.logDose(dueMorning, 'skipped');
    });
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);

    gate.resolve(buildEntry());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  test('the slot lock is date-scoped: the same slot on another day stays actionable', async () => {
    const gate = deferred<MedicationEntry>();
    let creates = 0;
    mockCreateEntry.mockImplementation(() => {
      creates += 1;
      return gate.promise;
    });
    const wrapper = createQueryWrapper(queryClient);
    const dashboard = renderHook(
      () => useLogDose(SELECTED_DATE, [], twoSlotMeds),
      { wrapper }
    );
    const pastDay = renderHook(
      () => useLogDose('2026-07-28', [], twoSlotMeds),
      { wrapper }
    );

    await act(async () => {
      dashboard.result.current.logDose(dueMorning, 'taken');
    });
    expect(dashboard.result.current.isSlotInFlight(dueMorning)).toBe(true);

    // The Dashboard is writing today's 08:00 slot. The same medication and
    // schedule on a different selected day is a different slot: that tap
    // proceeds instead of being dropped as "in flight".
    await act(async () => {
      pastDay.result.current.logDose(dueMorning, 'taken');
    });
    expect(creates).toBe(2);
    expect(pastDay.result.current.isSlotInFlight(dueMorning)).toBe(true);

    gate.resolve(buildEntry());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dashboard.result.current.isSlotInFlight(dueMorning)).toBe(false);
    expect(pastDay.result.current.isSlotInFlight(dueMorning)).toBe(false);
  });

  test('concurrent individual writes each release their own slot', async () => {
    const gates = [deferred<MedicationEntry>(), deferred<MedicationEntry>()];
    let creates = 0;
    mockCreateEntry.mockImplementation(
      () => gates[creates++ % gates.length].promise
    );
    const { result } = renderLogDose([], twoSlotMeds);

    // Two doses logged before the first request settles: both calls share
    // one mutation observer, and neither slot may stay locked afterwards.
    await act(async () => {
      result.current.logDose(dueMorning, 'taken');
      result.current.logDose(dueEvening, 'taken');
    });
    expect(result.current.isSlotInFlight(dueMorning)).toBe(true);
    expect(result.current.isSlotInFlight(dueEvening)).toBe(true);

    gates.forEach((gate) => gate.resolve(buildEntry()));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.isSlotInFlight(dueMorning)).toBe(false);
    expect(result.current.isSlotInFlight(dueEvening)).toBe(false);
  });

  test('an individual update conflicting with a newer decision is dropped silently', async () => {
    mockUpdateEntry.mockRejectedValue(
      Object.assign(new Error('conflict'), { statusCode: 409 })
    );
    const { result } = renderLogDose([
      buildEntry({ status: 'snoozed', taken_at: null }),
    ]);

    await act(async () => {
      result.current.logDose(buildDue(), 'taken');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Another writer decided this dose first: the stale tap must not
    // overwrite it, and must not claim success either.
    expect(mockUpdateEntry).toHaveBeenCalledTimes(1);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('logDosesBatch does not count a replay that stored a different status', async () => {
    // Another device skipped the slot after the local read: the server's
    // replay returns the skipped row, and the batch must not claim the mark.
    mockCreateEntry.mockResolvedValue(buildEntry({ status: 'skipped' }));
    const { result } = renderLogDose([], twoSlotMeds);

    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });

    expect(batchCount).toBe(0);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('an individual create that replays a different status does not claim success', async () => {
    mockCreateEntry.mockResolvedValue(buildEntry({ status: 'skipped' }));
    const { result } = renderLogDose([]);

    await act(async () => {
      result.current.logDose(buildDue(), 'taken');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockCreateEntry).toHaveBeenCalledTimes(1);
    expect(Toast.show).not.toHaveBeenCalled();
  });

  test('logDosesBatch fires the group dose buttons in series', async () => {
    const firstCreate = deferred<MedicationEntry>();
    let creates = 0;
    mockCreateEntry.mockImplementation(() => {
      creates += 1;
      return creates === 1
        ? firstCreate.promise
        : Promise.resolve(buildEntry());
    });
    const { result } = renderLogDose([], twoSlotMeds);

    let batchPromise!: Promise<number>;
    act(() => {
      batchPromise = result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The first button's write has not settled: the second has not been
    // pressed yet. A series of ordinary taps, not a parallel fan-out.
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);

    let batchCount = -1;
    await act(async () => {
      firstCreate.resolve(buildEntry());
      batchCount = await batchPromise;
    });
    expect(batchCount).toBe(2);
    expect(mockCreateEntry).toHaveBeenCalledTimes(2);
    expect(mockCreateEntry).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ schedule_id: 'sched-2' })
    );
  });

  test('logDosesBatch counts a landed dose beside a superseded one without error', async () => {
    const entries = [
      buildEntry({
        id: 'entry-1',
        schedule_id: 'sched-1',
        status: 'snoozed',
        taken_at: null,
      }),
    ];
    mockUpdateEntry.mockImplementation(async (id: string) => {
      if (id === 'entry-1') {
        throw Object.assign(new Error('conflict'), { statusCode: 409 });
      }
      return buildEntry();
    });
    const { result } = renderLogDose(entries, twoSlotMeds);

    let batchCount = -1;
    await act(async () => {
      batchCount = await result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });

    // The morning slot was decided elsewhere: the write conflicts, which is
    // neither a mark nor a failure. The evening slot lands: one mark, and
    // no error toast beside it.
    expect(batchCount).toBe(1);
    expect(Toast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });

  test('logDosesBatch stops pressing buttons when the account changes', async () => {
    const firstCreate = deferred<MedicationEntry>();
    let creates = 0;
    mockCreateEntry.mockImplementation(() => {
      creates += 1;
      return creates === 1
        ? firstCreate.promise
        : Promise.resolve(buildEntry());
    });
    const { result } = renderLogDose([], twoSlotMeds);

    let batchPromise!: Promise<number>;
    act(() => {
      batchPromise = result.current.logDosesBatch(
        [dueMorning, dueEvening],
        'taken'
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The account switches while the first dose's write is pending: the
    // sequence must not press the next button under the new identity -
    // the old account's medication IDs would ride along with it.
    bumpAccountGeneration();
    let batchCount = -1;
    await act(async () => {
      firstCreate.resolve(buildEntry());
      batchCount = await batchPromise;
    });

    // The first dose landed under the account that asked for it; the
    // second button was never pressed.
    expect(creates).toBe(1);
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);
    expect(batchCount).toBe(1);
  });
});
