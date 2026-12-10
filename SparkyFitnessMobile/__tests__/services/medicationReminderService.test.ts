import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { getCalendars } from 'expo-localization';
import { Platform } from 'react-native';
import { localDateTimeToUtc } from '@workspace/shared';

import {
  cancelMedicationRemindersForAccountChange,
  cancelMedicationRemindersOfOtherServers,
  reconcileMedicationReminders,
} from '../../src/services/medicationReminderService';
import {
  accountGeneration,
  bumpAccountGeneration,
} from '../../src/offline/accountGeneration';
import { __resetAlarmRearmForTests } from '../../src/services/reminderRearm';
import * as storage from '../../src/services/storage';
import type { ServerConfig } from '../../src/services/storage';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import type {
  MedicationDetail,
  MedicationEntry,
  MedicationSchedule,
} from '@workspace/shared';

const mockGetPerms = Notifications.getPermissionsAsync as jest.MockedFunction<
  typeof Notifications.getPermissionsAsync
>;
const mockSchedule =
  Notifications.scheduleNotificationAsync as jest.MockedFunction<
    typeof Notifications.scheduleNotificationAsync
  >;
const mockCancel =
  Notifications.cancelScheduledNotificationAsync as jest.MockedFunction<
    typeof Notifications.cancelScheduledNotificationAsync
  >;
const mockGetAllScheduled =
  Notifications.getAllScheduledNotificationsAsync as jest.MockedFunction<
    typeof Notifications.getAllScheduledNotificationsAsync
  >;
const mockSetChannel =
  Notifications.setNotificationChannelAsync as jest.MockedFunction<
    typeof Notifications.setNotificationChannelAsync
  >;

// Fixed "now": 2026-07-28 08:00 local. getTodayDate() and the past-dose
// cutoff in the service both derive from this.
const NOW = new Date(2026, 6, 28, 8, 0, 0);
const TODAY = '2026-07-28';
const BASE_KEY = `med_${TODAY}_med-1_sched-1_09:00`;

// The 7-day scheduling window starting at NOW.
const WINDOW_DATES = [
  '2026-07-28',
  '2026-07-29',
  '2026-07-30',
  '2026-07-31',
  '2026-08-01',
  '2026-08-02',
  '2026-08-03',
];

const baseKeyFor = (date: string) => `med_${date}_med-1_sched-1_09:00`;

function buildSchedule(
  overrides: Partial<MedicationSchedule> = {}
): MedicationSchedule {
  return {
    id: 'sched-1',
    medication_id: 'med-1',
    schedule_type_id: 'daily',
    time_of_day: '09:00',
    dose_amount: null,
    days_of_week: null,
    interval_days: null,
    day_of_month: null,
    cycle_on_days: null,
    cycle_off_days: null,
    prn_reason: null,
    prn_max_per_day: null,
    with_meal: null,
    start_date: null,
    end_date: null,
    active: true,
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-07-01T00:00:00Z',
    ...overrides,
  };
}

function buildMedication(
  overrides: Partial<MedicationDetail> = {}
): MedicationDetail {
  return {
    id: 'med-1',
    user_id: 'user-1',
    name: 'Metformin',
    display_name: null,
    type_id: 'pill',
    route_id: null,
    strength_value: null,
    strength_unit: null,
    dose_amount: 500,
    dose_unit: 'mg',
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
    schedules: [buildSchedule()],
    ...overrides,
  };
}

function buildEntry(overrides: Partial<MedicationEntry> = {}): MedicationEntry {
  return {
    id: 'entry-1',
    user_id: 'user-1',
    medication_id: 'med-1',
    schedule_id: 'sched-1',
    status: 'taken',
    taken_at: `${TODAY}T09:05:00Z`,
    scheduled_for: null,
    entry_date: TODAY,
    med_name_snapshot: null,
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: `${TODAY}T09:05:00Z`,
    updated_at: `${TODAY}T09:05:00Z`,
    ...overrides,
  };
}

function pendingRequest(
  identifier: string,
  data?: Record<string, string>
): Notifications.NotificationRequest {
  return {
    identifier,
    content: { data },
    trigger: null,
  } as unknown as Notifications.NotificationRequest;
}

function scheduledKeys(): string[] {
  return (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls.map(
    (c) => c[0].content.data?.key as string
  );
}

// A notification store the scheduling, listing and cancelling mocks share, so
// a later pass sees what an earlier one scheduled.
function notificationStore(): Map<string, Notifications.NotificationRequest> {
  const scheduled = new Map<string, Notifications.NotificationRequest>();
  let nextId = 0;
  mockSchedule.mockImplementation(async (request) => {
    const identifier = `n-${nextId++}`;
    scheduled.set(
      identifier,
      pendingRequest(identifier, request.content.data as Record<string, string>)
    );
    return identifier;
  });
  mockGetAllScheduled.mockImplementation(async () => [...scheduled.values()]);
  mockCancel.mockImplementation(async (id: string) => {
    scheduled.delete(id);
  });
  return scheduled;
}

function scheduledFor(medicationId: string): boolean {
  return mockSchedule.mock.calls.some(
    ([request]) => request.content.data?.medicationId === medicationId
  );
}

function medicationsScheduled(
  scheduled: Map<string, Notifications.NotificationRequest>
): Set<unknown> {
  return new Set(
    [...scheduled.values()].map((request) => request.content.data?.medicationId)
  );
}

describe('reconcileMedicationReminders', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    __resetAppPreferencesStoreForTests();
    mockGetPerms.mockReset().mockResolvedValue({ status: 'granted' } as never);
    mockSchedule.mockReset().mockResolvedValue('notif-id' as never);
    mockCancel.mockReset().mockResolvedValue(undefined);
    mockGetAllScheduled.mockReset().mockResolvedValue([]);
    mockSetChannel.mockClear();
    __resetAlarmRearmForTests();
    Object.defineProperty(Platform, 'OS', {
      get: () => 'ios',
      configurable: true,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('when reminders are off', () => {
    it.each([
      ['medication reminders pref', { medicationRemindersEnabled: false }],
      ['app notifications toggle', { notificationsEnabled: false }],
    ])(
      'cancels pending medication reminders when the %s is off',
      async (_label, prefs) => {
        useAppPreferencesStore.setState(prefs);
        mockGetAllScheduled.mockResolvedValue([
          pendingRequest('n1', { medicationId: 'med-1', key: BASE_KEY }),
          pendingRequest('n2', undefined),
        ]);

        await reconcileMedicationReminders([buildMedication()], [], {
          active: true,
        });

        expect(mockCancel).toHaveBeenCalledTimes(1);
        expect(mockCancel).toHaveBeenCalledWith('n1');
        expect(mockSchedule).not.toHaveBeenCalled();
      }
    );

    it('cancels pending medication reminders when the OS permission is not granted', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as never);
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('n1', { medicationId: 'med-1', key: BASE_KEY }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('n1');
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('never cancels non-medication notifications', async () => {
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('rest-timer', { workoutId: 'w1' }),
        pendingRequest('fasting-goal', undefined),
      ]);

      await reconcileMedicationReminders([], [], { active: true });

      expect(mockCancel).not.toHaveBeenCalled();
    });
  });

  describe('when Medications is turned off (#3487)', () => {
    it('logs waiting presses first, then cancels and dismisses every reminder, snoozed copies included, without writing a preference', async () => {
      const handlerMod =
        require('../../src/services/medicationNotificationHandler') as typeof import('../../src/services/medicationNotificationHandler');
      const steps: string[] = [];
      const flushSpy = jest
        .spyOn(handlerMod, 'flushPendingMedicationNotificationActions')
        .mockImplementation(async () => {
          steps.push('flush');
          return false;
        });
      mockCancel.mockImplementation(async (id: string) => {
        steps.push(`cancel ${id}`);
      });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('base', { medicationId: 'med-1', key: BASE_KEY }),
        pendingRequest('snoozed', {
          medicationId: 'med-1',
          key: `${BASE_KEY}_snooze_12345`,
          baseKey: BASE_KEY,
          isSnoozed: 'true',
        }),
        pendingRequest('rest-timer', { workoutId: 'w1' }),
      ]);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValueOnce([
        {
          request: {
            identifier: 'delivered-med',
            content: { data: { medicationId: 'med-1' } },
          },
        },
      ]);
      const dismiss = Notifications.dismissNotificationAsync as jest.Mock;
      dismiss.mockClear();
      const prefsWritten = jest.fn();
      const unsubscribe = useAppPreferencesStore.subscribe(prefsWritten);

      try {
        await reconcileMedicationReminders([buildMedication()], [], {
          active: false,
        });
      } finally {
        unsubscribe();
        flushSpy.mockRestore();
      }

      expect(steps).toEqual(['flush', 'cancel base', 'cancel snoozed']);
      expect(dismiss).toHaveBeenCalledWith('delivered-med');
      expect(mockSchedule).not.toHaveBeenCalled();
      // Reminders come back as they were when it is turned on again.
      expect(prefsWritten).not.toHaveBeenCalled();
      expect(useAppPreferencesStore.getState().medicationRemindersEnabled).toBe(
        true
      );
    });

    it('forgets the snoozed doses with their cancelled copies, so turned back on the same day a snoozed slot gets its remaining repeats', async () => {
      const AsyncStorage =
        require('@react-native-async-storage/async-storage') as {
          setItem: (k: string, v: string) => Promise<void>;
          getItem: (k: string) => Promise<string | null>;
        };
      // Dose at 07:55, snoozed after it fired; now 08:00.
      const snoozedBaseKey = `med_${TODAY}_med-1_sched-1_07:55`;
      const medication = buildMedication({
        schedules: [buildSchedule({ time_of_day: '07:55' })],
      });
      await AsyncStorage.setItem(
        'snoozed_medication_reminders',
        JSON.stringify([
          {
            baseKey: snoozedBaseKey,
            entryDate: TODAY,
            doses: [{ medicationId: 'med-1', scheduleId: 'sched-1' }],
          },
        ])
      );

      await reconcileMedicationReminders([medication], [], { active: false });

      expect(
        JSON.parse(
          (await AsyncStorage.getItem('snoozed_medication_reminders')) ?? '[]'
        )
      ).toEqual([]);

      await reconcileMedicationReminders([medication], [], { active: true });

      expect(scheduledKeys()).toEqual(
        expect.arrayContaining([
          `${snoozedBaseKey}_10`,
          `${snoozedBaseKey}_20`,
          `${snoozedBaseKey}_30`,
        ])
      );
    });
  });

  describe('while it is not known whether Medications is on (#3487)', () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage') as {
        setItem: (k: string, v: string) => Promise<void>;
        getItem: (k: string) => Promise<string | null>;
        removeItem: (k: string) => Promise<void>;
      };
    const SNOOZED_KEY = 'snoozed_medication_reminders';
    const OTHER_BASE_KEY = baseKeyFor(TODAY).replace('med-1', 'med-9');

    afterEach(async () => {
      jest.restoreAllMocks();
      await AsyncStorage.removeItem(SNOOZED_KEY);
    });

    it('cancels and dismisses only the reminders of a server switched away from, and forgets their snoozes', async () => {
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-b');
      await AsyncStorage.setItem(
        SNOOZED_KEY,
        JSON.stringify([
          {
            baseKey: BASE_KEY,
            entryDate: TODAY,
            doses: [{ medicationId: 'med-1', scheduleId: 'sched-1' }],
          },
          {
            baseKey: OTHER_BASE_KEY,
            entryDate: TODAY,
            doses: [{ medicationId: 'med-9', scheduleId: 'sched-1' }],
          },
        ])
      );
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('old-server', {
          medicationId: 'med-1',
          key: BASE_KEY,
          serverId: 'server-a',
        }),
        pendingRequest('old-server-snooze', {
          medicationId: 'med-1',
          key: `${BASE_KEY}_snooze_12345`,
          baseKey: BASE_KEY,
          isSnoozed: 'true',
          serverId: 'server-a',
        }),
        pendingRequest('this-server-snooze', {
          medicationId: 'med-9',
          key: `${OTHER_BASE_KEY}_snooze_12345`,
          baseKey: OTHER_BASE_KEY,
          isSnoozed: 'true',
          serverId: 'server-b',
        }),
        pendingRequest('unstamped', { medicationId: 'med-3', key: 'old' }),
        pendingRequest('rest-timer', { workoutId: 'w1', serverId: 'server-a' }),
      ]);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValueOnce([
        {
          request: {
            identifier: 'delivered-old',
            content: { data: { medicationId: 'med-1', serverId: 'server-a' } },
          },
        },
        {
          request: {
            identifier: 'delivered-this',
            content: { data: { medicationId: 'med-2', serverId: 'server-b' } },
          },
        },
      ]);
      const dismiss = Notifications.dismissNotificationAsync as jest.Mock;
      dismiss.mockClear();

      await cancelMedicationRemindersOfOtherServers();

      expect(mockCancel.mock.calls.map(([id]) => id).sort()).toEqual([
        'old-server',
        'old-server-snooze',
      ]);
      expect(dismiss).toHaveBeenCalledWith('delivered-old');
      expect(dismiss).not.toHaveBeenCalledWith('delivered-this');
      expect(mockSchedule).not.toHaveBeenCalled();
      // The cancelled snooze no longer marks its slot; the active server's
      // snooze is kept.
      const snoozed = JSON.parse(
        (await AsyncStorage.getItem(SNOOZED_KEY)) ?? '[]'
      ) as { baseKey: string }[];
      expect(snoozed.map((item) => item.baseKey)).toEqual([OTHER_BASE_KEY]);
    });

    it('leaves every reminder as it is when the active server cannot be read', async () => {
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockRejectedValue(new Error('storage unavailable'));
      // A keychain failure that would make the whole config read as none.
      jest.spyOn(storage, 'getActiveServerConfig').mockResolvedValue(null);
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('stamped', {
          medicationId: 'med-1',
          key: BASE_KEY,
          serverId: 'server-a',
        }),
      ]);

      await cancelMedicationRemindersOfOtherServers();

      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('runs after a pass under way, and a waiting pass read for the previous server does nothing', async () => {
      // The pass under way was made for server A; then the person switched
      // to server B, whose choices are not known yet.
      jest
        .spyOn(storage, 'getActiveServerConfig')
        .mockResolvedValue({ id: 'server-a' } as ServerConfig);
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-b');
      const scheduled = notificationStore();

      const underWay = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });
      const waiting = reconcileMedicationReminders(
        [buildMedication({ id: 'med-2' })],
        [],
        { active: true, serverId: 'server-a' }
      );
      const cancel = cancelMedicationRemindersOfOtherServers();
      await Promise.all([underWay, waiting, cancel]);

      expect(scheduledFor('med-1')).toBe(true);
      expect(scheduledFor('med-2')).toBe(false);
      expect([...scheduled.values()]).toEqual([]);
    });

    it("keeps a waiting Medications-off pass when the other servers' cancel joins it", async () => {
      jest
        .spyOn(storage, 'getActiveServerConfig')
        .mockResolvedValue({ id: 'server-b' } as ServerConfig);
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-b');
      const scheduled = notificationStore();

      const underWay = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });
      // Medications was turned off while that pass ran, and then the state
      // became unknown (a read failed) before the off pass started.
      const off = reconcileMedicationReminders([], [], { active: false });
      const cancel = cancelMedicationRemindersOfOtherServers();
      await Promise.all([underWay, off, cancel]);

      expect(scheduledFor('med-1')).toBe(true);
      // The off pass still ran: this server's reminders are gone too.
      expect([...scheduled.values()]).toEqual([]);
    });

    it('does nothing for a pass read for another server, but still logs waiting presses', async () => {
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-b');
      const handlerMod =
        require('../../src/services/medicationNotificationHandler') as typeof import('../../src/services/medicationNotificationHandler');
      const flushSpy = jest
        .spyOn(handlerMod, 'flushPendingMedicationNotificationActions')
        .mockResolvedValue(false);
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('this-server', {
          medicationId: 'med-1',
          key: BASE_KEY,
          serverId: 'server-b',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: false,
        serverId: 'server-a',
      });

      expect(flushSpy).toHaveBeenCalled();
      expect(mockCancel).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('when the account on the phone changes', () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage') as {
        setItem: (k: string, v: string) => Promise<void>;
        getItem: (k: string) => Promise<string | null>;
        removeItem: (k: string) => Promise<void>;
      };

    afterEach(async () => {
      jest.restoreAllMocks();
      await AsyncStorage.removeItem('snoozed_medication_reminders');
    });

    it("cancels every medication reminder, drops the previous account's waiting pass and forgets the snoozes", async () => {
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-a');
      await AsyncStorage.setItem(
        'snoozed_medication_reminders',
        JSON.stringify([
          {
            baseKey: BASE_KEY,
            entryDate: TODAY,
            doses: [{ medicationId: 'med-1', scheduleId: 'sched-1' }],
          },
        ])
      );
      const scheduled = notificationStore();

      // Same server, another account: the stamps cannot tell them apart.
      const underWay = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });
      const waiting = reconcileMedicationReminders(
        [buildMedication({ id: 'med-2' })],
        [],
        { active: true }
      );
      const change = cancelMedicationRemindersForAccountChange();
      // The new account's reconcile joins the same waiting work, and runs
      // after the cancel, so its reminders stay.
      const next = reconcileMedicationReminders(
        [buildMedication({ id: 'med-3' })],
        [],
        { active: true }
      );
      await Promise.all([underWay, waiting, change, next]);

      expect(scheduledFor('med-1')).toBe(true);
      expect(scheduledFor('med-2')).toBe(false);
      expect(medicationsScheduled(scheduled)).toEqual(new Set(['med-3']));
      expect(await AsyncStorage.getItem('snoozed_medication_reminders')).toBe(
        null
      );
    });

    it.each([
      ['another account on the same server', 'server-a'],
      ['another server', 'server-b'],
    ])(
      "drops a pass read before a change to %s, without taking the place of the new account's",
      async (_label, activeServerId) => {
        jest
          .spyOn(storage, 'getActiveServerConfigId')
          .mockResolvedValue(activeServerId);
        const scheduled = notificationStore();

        // The background task started its reads for the previous account.
        const readUnder = accountGeneration();
        const underWay = reconcileMedicationReminders([buildMedication()], [], {
          active: true,
        });
        // The account changes, as useAuth does it: the cancel, then the count.
        const change = cancelMedicationRemindersForAccountChange();
        bumpAccountGeneration();
        const fresh = reconcileMedicationReminders(
          [buildMedication({ id: 'med-3' })],
          [],
          { active: true }
        );
        const stale = reconcileMedicationReminders(
          [buildMedication({ id: 'med-2' })],
          [],
          { active: true, serverId: 'server-a', accountGeneration: readUnder }
        );
        await Promise.all([underWay, change, fresh, stale]);

        expect(scheduledFor('med-2')).toBe(false);
        expect(medicationsScheduled(scheduled)).toEqual(new Set(['med-3']));
      }
    );

    it('skips a waiting pass when the account changes before it runs', async () => {
      jest
        .spyOn(storage, 'getActiveServerConfigId')
        .mockResolvedValue('server-a');
      const scheduled = notificationStore();

      const underWay = reconcileMedicationReminders([buildMedication()], [], {
        active: false,
      });
      const waiting = reconcileMedicationReminders(
        [buildMedication({ id: 'med-2' })],
        [],
        { active: true, accountGeneration: accountGeneration() }
      );
      bumpAccountGeneration();
      await Promise.all([underWay, waiting]);

      expect(scheduledFor('med-2')).toBe(false);
      expect([...scheduled.values()]).toEqual([]);
    });
  });

  describe('scheduling', () => {
    it('schedules a base reminder plus 10/20/30-minute repeats for an unlogged future dose', async () => {
      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockSchedule).toHaveBeenNthCalledWith(1, {
        content: {
          title: 'Medication reminder',
          body: 'Scheduled dose: Metformin (500 mg)',
          sound: true,
          categoryIdentifier: 'medication-reminder',
          data: {
            medicationId: 'med-1',
            scheduleId: 'sched-1',
            userId: 'user-1',
            entryDate: TODAY,
            key: BASE_KEY,
            baseKey: BASE_KEY,
            hideNames: 'false',
            locale: 'en',
            scheduledForMs: String(new Date(2026, 6, 28, 9, 0, 0, 0).getTime()),
          },
        },
        trigger: {
          type: 'date',
          date: new Date(2026, 6, 28, 9, 0, 0, 0),
          channelId: 'medication-reminders',
        },
      });

      const repeatCalls = mockSchedule.mock.calls.slice(1, 4);
      expect(repeatCalls.map((c) => c[0].content.data?.key)).toEqual([
        `${BASE_KEY}_10`,
        `${BASE_KEY}_20`,
        `${BASE_KEY}_30`,
      ]);
      expect(
        repeatCalls.map((c) => (c[0].trigger as { date: Date }).date)
      ).toEqual([
        new Date(2026, 6, 28, 9, 10, 0, 0),
        new Date(2026, 6, 28, 9, 20, 0, 0),
        new Date(2026, 6, 28, 9, 30, 0, 0),
      ]);
      // Repeats keep pointing at the base dose so a "taken" response can
      // sweep the whole chain.
      expect(
        repeatCalls.every((c) => c[0].content.data?.baseKey === BASE_KEY)
      ).toBe(true);
    });

    it('schedules base reminders for the whole 7-day window, with repeats only today', async () => {
      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockSchedule).toHaveBeenCalledTimes(10);
      const keys = scheduledKeys();
      for (const date of WINDOW_DATES) {
        expect(keys).toContain(baseKeyFor(date));
      }
      expect(
        keys.filter(
          (k) => k.endsWith('_10') || k.endsWith('_20') || k.endsWith('_30')
        )
      ).toEqual([`${BASE_KEY}_10`, `${BASE_KEY}_20`, `${BASE_KEY}_30`]);

      // Future reminders log the dose against their own day, not today.
      const day3 = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.key === baseKeyFor('2026-07-31')
      );
      expect(day3?.[0].content.data?.entryDate).toBe('2026-07-31');
      expect((day3?.[0].trigger as { date: Date }).date).toEqual(
        new Date(2026, 6, 31, 9, 0, 0, 0)
      );
    });

    it('schedules only base reminders when repeats are disabled', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(scheduledKeys()).toEqual(WINDOW_DATES.map(baseKeyFor));
    });

    it('omits the dose suffix from the body when the medication has no dose amount', async () => {
      await reconcileMedicationReminders(
        [buildMedication({ dose_amount: null, dose_unit: null })],
        [],
        { active: true }
      );

      expect(mockSchedule.mock.calls[0][0].content.body).toBe(
        'Scheduled dose: Metformin'
      );
    });

    it.each([['taken'], ['skipped']] as const)(
      'drops today and cancels the pending chain when the dose is %s',
      async (status) => {
        mockGetAllScheduled.mockResolvedValue([
          pendingRequest('n1', { medicationId: 'med-1', key: BASE_KEY }),
          pendingRequest('n2', {
            medicationId: 'med-1',
            key: `${BASE_KEY}_10`,
          }),
        ]);

        await reconcileMedicationReminders(
          [buildMedication()],
          [buildEntry({ status })],
          { active: true }
        );

        expect(scheduledKeys()).toEqual(WINDOW_DATES.slice(1).map(baseKeyFor));
        expect(mockCancel).toHaveBeenCalledTimes(2);
        expect(mockCancel).toHaveBeenCalledWith('n1');
        expect(mockCancel).toHaveBeenCalledWith('n2');
      }
    );

    it('still schedules when the only entry is snoozed', async () => {
      await reconcileMedicationReminders(
        [buildMedication()],
        [buildEntry({ status: 'snoozed' })],
        { active: true }
      );

      expect(mockSchedule).toHaveBeenCalledTimes(10);
    });

    it('still schedules when the logged entry belongs to a different schedule', async () => {
      await reconcileMedicationReminders(
        [buildMedication()],
        [buildEntry({ schedule_id: 'sched-other' })],
        { active: true }
      );

      expect(mockSchedule).toHaveBeenCalledTimes(10);
    });

    it('treats a schedule-less entry for the medication as logging today, like the dashboard card', async () => {
      await reconcileMedicationReminders(
        [buildMedication()],
        [buildEntry({ schedule_id: null })],
        { active: true }
      );

      expect(scheduledKeys()).toEqual(WINDOW_DATES.slice(1).map(baseKeyFor));
    });

    it('skips schedules with no time of day', async () => {
      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: null })],
          }),
        ],
        [],
        { active: true }
      );

      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('skips inactive medications', async () => {
      await reconcileMedicationReminders(
        [buildMedication({ is_active: false })],
        [],
        { active: true }
      );

      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('skips today entirely when the dose time and all repeats are in the past', async () => {
      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: '07:00' })],
          }),
        ],
        [],
        { active: true }
      );

      expect(mockSchedule).toHaveBeenCalledTimes(6);
      expect(scheduledKeys().every((k) => !k.includes(TODAY))).toBe(true);
    });

    it('schedules only the still-future repeats when the base time just passed', async () => {
      // Dose at 07:55, now 08:00: base is past, repeats land at 08:05/08:15/08:25.
      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: '07:55' })],
          }),
        ],
        [],
        { active: true }
      );

      expect(mockSchedule).toHaveBeenCalledTimes(9);
      const baseKey = `med_${TODAY}_med-1_sched-1_07:55`;
      expect(scheduledKeys().slice(0, 3)).toEqual([
        `${baseKey}_10`,
        `${baseKey}_20`,
        `${baseKey}_30`,
      ]);
    });

    it('replaces pending reminders when the effective app language changes', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('english', {
          medicationId: 'med-1',
          key: BASE_KEY,
          hideNames: 'false',
          locale: 'pl',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('english');
      expect(mockSchedule.mock.calls[0][0].content.data?.locale).toBe('en');
    });

    it('does not reschedule a dose whose base reminder is already pending', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('n1', {
          medicationId: 'med-1',
          key: BASE_KEY,
          scheduledForMs: String(new Date(2026, 6, 28, 9, 0, 0, 0).getTime()),
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).not.toHaveBeenCalled();
      expect(scheduledKeys()).toEqual(WINDOW_DATES.slice(1).map(baseKeyFor));
    });

    it('adds the repeat pings behind an already-pending base reminder when repeats turn on mid-day', async () => {
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('n1', {
          medicationId: 'med-1',
          key: BASE_KEY,
          scheduledForMs: String(new Date(2026, 6, 28, 9, 0, 0, 0).getTime()),
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).not.toHaveBeenCalled();
      const keys = scheduledKeys();
      expect(keys).not.toContain(BASE_KEY);
      expect(keys).toEqual(
        expect.arrayContaining([
          `${BASE_KEY}_10`,
          `${BASE_KEY}_20`,
          `${BASE_KEY}_30`,
        ])
      );
    });

    it('replaces legacy pending reminders that carry no stamped fire instant', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('legacy-unstamped', {
          medicationId: 'med-1',
          key: BASE_KEY,
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('legacy-unstamped');
      expect(scheduledKeys()).toContain(BASE_KEY);
    });

    it('cancels PST-scheduled lookahead reminders and reschedules them in CST after traveling east', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      // 2026-11-17 16:00:00Z = 08:00 PST (America/Los_Angeles) = 10:00 CST (America/Chicago)
      jest.setSystemTime(new Date('2026-11-17T16:00:00.000Z'));

      const med = buildMedication({
        schedules: [buildSchedule({ time_of_day: '17:15:00' })],
      });

      // Step 1: Schedule 7 days while in Seattle (America/Los_Angeles, UTC-8)
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Los_Angeles',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      await reconcileMedicationReminders([med], [], { active: true });
      expect(mockSchedule).toHaveBeenCalledTimes(7);

      const pstScheduledRequests = mockSchedule.mock.calls.map((call, index) =>
        pendingRequest(
          `pst-${index}`,
          call[0].content.data as Record<string, string>
        )
      );
      const pstTodayTrigger = (
        mockSchedule.mock.calls[0][0].trigger as { date: Date }
      ).date;
      // 17:15 PST = 2026-11-18T01:15:00.000Z
      expect(pstTodayTrigger.toISOString()).toBe('2026-11-18T01:15:00.000Z');

      // Step 2: Return to America/Chicago (CST, UTC-6) with PST notifications still pending
      mockSchedule.mockClear();
      mockCancel.mockClear();
      mockGetAllScheduled.mockResolvedValue(pstScheduledRequests);
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Chicago',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      await reconcileMedicationReminders([med], [], { active: true });

      // Every PST reminder across the 7-day lookahead is cancelled and replaced in CST
      expect(mockCancel).toHaveBeenCalledTimes(7);
      for (let i = 0; i < 7; i++) {
        expect(mockCancel).toHaveBeenCalledWith(`pst-${i}`);
      }
      expect(mockSchedule).toHaveBeenCalledTimes(7);

      const cstTodayTrigger = (
        mockSchedule.mock.calls[0][0].trigger as { date: Date }
      ).date;
      // 17:15 CST = 2026-11-17T23:15:00.000Z (2 hours earlier than PST)
      expect(cstTodayTrigger.toISOString()).toBe('2026-11-17T23:15:00.000Z');
      expect(cstTodayTrigger.getTime()).toBe(
        localDateTimeToUtc('2026-11-17T17:15:00', 'America/Chicago').getTime()
      );

      // Restore default mock behavior for subsequent tests
      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });

    it('cancels a pending PST reminder without re-firing when the CST dose time has already passed', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      // 2026-11-17 16:00:00Z = 10:00 CST (09:00 CST has passed, but 09:00 PST = 17:00Z is still future)
      jest.setSystemTime(new Date('2026-11-17T16:00:00.000Z'));
      const pstNineAmMs = localDateTimeToUtc(
        '2026-11-17T09:00:00',
        'America/Los_Angeles'
      ).getTime();

      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('pst-morning', {
          medicationId: 'med-1',
          key: 'med_2026-11-17_med-1_sched-1_09:00:00',
          baseKey: 'med_2026-11-17_med-1_sched-1_09:00:00',
          hideNames: 'false',
          locale: 'en',
          scheduledForMs: String(pstNineAmMs),
        }),
      ]);
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Chicago',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: '09:00:00' })],
          }),
        ],
        [],
        { active: true }
      );

      // The 11:00 CST (09:00 PST) pending notification is cancelled, and today's
      // already-past 09:00 CST slot is not scheduled; only the next 6 days are scheduled.
      expect(mockCancel).toHaveBeenCalledWith('pst-morning');
      expect(mockSchedule).toHaveBeenCalledTimes(6);
      expect(scheduledKeys().some((k) => k.includes('2026-11-17'))).toBe(false);

      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });

    it('dismisses an already-delivered reminder that fired early in an eastern timezone when moving west', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      // 2026-11-17 15:30:00Z = 09:30 CST (already fired in Chicago), 07:30 PST (not due yet in Seattle)
      jest.setSystemTime(new Date('2026-11-17T15:30:00.000Z'));
      const cstNineAmMs = localDateTimeToUtc(
        '2026-11-17T09:00:00',
        'America/Chicago'
      ).getTime();
      const key = 'med_2026-11-17_med-1_sched-1_09:00:00';

      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'early-cst-banner',
            content: {
              data: {
                medicationId: 'med-1',
                key,
                baseKey: key,
                hideNames: 'false',
                locale: 'en',
                scheduledForMs: String(cstNineAmMs),
              },
            },
          },
        },
      ]);
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Los_Angeles',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: '09:00:00' })],
          }),
        ],
        [],
        { active: true }
      );

      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'early-cst-banner'
      );
      const todayCall = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.key === key
      );
      expect(
        (todayCall?.[0].trigger as { date: Date }).date.toISOString()
      ).toBe('2026-11-17T17:00:00.000Z');

      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });

    it('dismisses an unstamped legacy banner whose local dose time is still in the future while keeping already-due unstamped banners', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      // 2026-11-17 15:30:00Z = 07:30 PST: 07:00 PST is already due, 09:00 PST is still future
      jest.setSystemTime(new Date('2026-11-17T15:30:00.000Z'));
      const dueKey = 'med_2026-11-17_med-due_sched-due_07:00:00';
      const earlyKey = 'med_2026-11-17_med-early_sched-early_09:00:00';

      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'legacy-due-banner',
            content: {
              data: {
                medicationId: 'med-due',
                key: dueKey,
                baseKey: dueKey,
                hideNames: 'false',
                locale: 'en',
              },
            },
          },
        },
        {
          request: {
            identifier: 'legacy-early-banner',
            content: {
              data: {
                medicationId: 'med-early',
                key: earlyKey,
                baseKey: earlyKey,
                hideNames: 'false',
                locale: 'en',
              },
            },
          },
        },
      ]);
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Los_Angeles',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      await reconcileMedicationReminders(
        [
          buildMedication({
            id: 'med-due',
            schedules: [
              buildSchedule({
                id: 'sched-due',
                medication_id: 'med-due',
                time_of_day: '07:00:00',
              }),
            ],
          }),
          buildMedication({
            id: 'med-early',
            schedules: [
              buildSchedule({
                id: 'sched-early',
                medication_id: 'med-early',
                time_of_day: '09:00:00',
              }),
            ],
          }),
        ],
        [],
        { active: true }
      );

      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'legacy-early-banner'
      );
      expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalledWith(
        'legacy-due-banner'
      );

      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });

    it('cancels stale reminders from a previous day and schedules fresh ones', async () => {
      const staleKey = 'med_2026-07-27_med-1_sched-1_09:00';
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('stale', { medicationId: 'med-1', key: staleKey }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('stale');
      expect(mockSchedule).toHaveBeenCalledTimes(10);
    });

    it('cancels medication notifications that carry no key', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('legacy', { medicationId: 'med-1' }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('legacy');
      expect(mockSchedule).toHaveBeenCalledTimes(7);
    });

    it('stops the lookahead at a schedule end date', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });

      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ end_date: '2026-07-30' })],
          }),
        ],
        [],
        { active: true }
      );

      expect(scheduledKeys()).toEqual([
        baseKeyFor('2026-07-28'),
        baseKeyFor('2026-07-29'),
        baseKeyFor('2026-07-30'),
      ]);
    });
  });

  describe('hide names', () => {
    beforeEach(() => {
      useAppPreferencesStore.setState({ medicationReminderHideNames: true });
    });

    it('uses a generic body with no medication name or dose', async () => {
      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      for (const call of mockSchedule.mock.calls) {
        expect(call[0].content.body).toBe('You have a scheduled dose');
        expect(call[0].content.data?.hideNames).toBe('true');
      }
    });

    it('cancels pending named reminders and reschedules them censored when the preference turns on', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('named', {
          medicationId: 'med-1',
          key: BASE_KEY,
          hideNames: 'false',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('named');
      expect(scheduledKeys()).toEqual(WINDOW_DATES.map(baseKeyFor));
    });

    it('treats unstamped pending reminders as named and replaces them', async () => {
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('legacy-named', {
          medicationId: 'med-1',
          key: BASE_KEY,
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('legacy-named');
      expect(scheduledKeys()).toContain(BASE_KEY);
    });

    it('cancels pending censored reminders and reschedules them named when the preference turns back off', async () => {
      useAppPreferencesStore.setState({
        medicationReminderHideNames: false,
        medicationReminderRepeats: false,
      });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('censored', {
          medicationId: 'med-1',
          key: BASE_KEY,
          hideNames: 'true',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('censored');
      const base = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.key === BASE_KEY
      );
      expect(base?.[0].content.body).toBe('Scheduled dose: Metformin (500 mg)');
    });
  });

  // Android drops a force-stopped app's alarms but expo-notifications still
  // lists the requests, so a pass that trusts the list never re-arms them (#3738).
  describe('after an Android force stop (#3738)', () => {
    const asPlatform = (os: 'android' | 'ios') =>
      Object.defineProperty(Platform, 'OS', {
        get: () => os,
        configurable: true,
      });

    it('schedules the listed reminders again in the first pass of a process, then leaves them alone', async () => {
      asPlatform('android');
      const scheduled = notificationStore();
      const meds = [buildMedication()];

      await reconcileMedicationReminders(meds, [], { active: true });
      const armed = scheduled.size;
      expect(armed).toBeGreaterThan(0);

      // A new process: the list still holds every reminder.
      __resetAlarmRearmForTests();
      mockSchedule.mockClear();
      mockCancel.mockClear();
      await reconcileMedicationReminders(meds, [], { active: true });

      expect(mockCancel).toHaveBeenCalledTimes(armed);
      expect(mockSchedule).toHaveBeenCalledTimes(armed);
      expect(scheduled.size).toBe(armed);

      // The same process again: nothing to do.
      mockSchedule.mockClear();
      mockCancel.mockClear();
      await reconcileMedicationReminders(meds, [], { active: true });
      expect(mockCancel).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('leaves the listed reminders alone on iOS, where they survive a force quit', async () => {
      asPlatform('ios');
      const scheduled = notificationStore();
      const meds = [buildMedication()];

      await reconcileMedicationReminders(meds, [], { active: true });
      __resetAlarmRearmForTests();
      mockSchedule.mockClear();
      mockCancel.mockClear();
      await reconcileMedicationReminders(meds, [], { active: true });

      expect(scheduled.size).toBeGreaterThan(0);
      expect(mockCancel).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('does not count a pass that scheduled nothing as re-armed', async () => {
      asPlatform('android');
      const scheduled = notificationStore();
      const meds = [buildMedication()];
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      await reconcileMedicationReminders(meds, [], { active: true });
      expect(scheduled.size).toBe(0);

      useAppPreferencesStore.setState({ medicationRemindersEnabled: true });
      await reconcileMedicationReminders(meds, [], { active: true });
      expect(scheduled.size).toBeGreaterThan(0);
    });

    it('rebuilds a listed snooze at the time it was due', async () => {
      asPlatform('android');
      const snoozeFireAt = new Date('2026-07-28T09:45:00');
      const snoozeKey = `${BASE_KEY}_snooze_${snoozeFireAt.getTime()}`;
      mockGetAllScheduled.mockResolvedValue([
        {
          identifier: 'listed-snooze',
          content: {
            title: 'Medication reminder',
            body: 'Scheduled dose: Metformin (500 mg)',
            data: {
              medicationId: 'med-1',
              scheduleId: 'sched-1',
              entryDate: TODAY,
              key: snoozeKey,
              baseKey: BASE_KEY,
              isSnoozed: 'true',
              hideNames: 'false',
              locale: 'en',
            },
          } as unknown as Notifications.NotificationContent,
          trigger: {
            type: 'date',
            value: snoozeFireAt.getTime(),
          } as unknown as Notifications.NotificationTrigger,
        },
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('listed-snooze');
      const rebuiltIndex = mockSchedule.mock.calls.findIndex(
        (c) => c[0].content.data?.key === snoozeKey
      );
      expect(mockSchedule.mock.calls[rebuiltIndex]?.[0].trigger).toEqual(
        expect.objectContaining({ date: snoozeFireAt })
      );
      // The listed copy goes only once its replacement is scheduled.
      const cancelIndex = mockCancel.mock.calls.findIndex(
        ([id]) => id === 'listed-snooze'
      );
      expect(mockSchedule.mock.invocationCallOrder[rebuiltIndex]).toBeLessThan(
        mockCancel.mock.invocationCallOrder[cancelIndex]
      );
    });

    it('keeps a listed snooze when its replacement cannot be scheduled, and tries again next pass', async () => {
      asPlatform('android');
      const snoozeFireAt = new Date('2026-07-28T09:45:00');
      const snoozeKey = `${BASE_KEY}_snooze_${snoozeFireAt.getTime()}`;
      mockGetAllScheduled.mockResolvedValue([
        {
          identifier: 'listed-snooze',
          content: {
            title: 'Medication reminder',
            body: 'Scheduled dose: Metformin (500 mg)',
            data: {
              medicationId: 'med-1',
              scheduleId: 'sched-1',
              entryDate: TODAY,
              key: snoozeKey,
              baseKey: BASE_KEY,
              isSnoozed: 'true',
              hideNames: 'false',
              locale: 'en',
            },
          } as unknown as Notifications.NotificationContent,
          trigger: {
            type: 'date',
            value: snoozeFireAt.getTime(),
          } as unknown as Notifications.NotificationTrigger,
        },
      ]);
      const meds = [buildMedication()];

      // Scheduling fails: the stored copy must stay, since no stored record
      // holds its fire time.
      mockSchedule.mockRejectedValue(new Error('scheduling failed'));
      await reconcileMedicationReminders(meds, [], { active: true });
      expect(mockCancel).not.toHaveBeenCalledWith('listed-snooze');

      // Not counted as re-armed: the next pass tries again and succeeds.
      mockSchedule.mockReset().mockResolvedValue('notif-id' as never);
      mockCancel.mockClear();
      await reconcileMedicationReminders(meds, [], { active: true });
      expect(mockCancel).toHaveBeenCalledWith('listed-snooze');
      expect(
        mockSchedule.mock.calls.some(
          (c) => c[0].content.data?.key === snoozeKey
        )
      ).toBe(true);
    });
  });

  describe('platform channel', () => {
    it('ensures the Android medication channel before scheduling', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockSetChannel).toHaveBeenCalledWith(
        'medication-reminders',
        expect.objectContaining({
          importance: AndroidImportance.HIGH,
        })
      );
    });
  });

  describe('locking', () => {
    it('coalesces overlapping calls into one queued trailing pass that reads the latest inputs and live timezone', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      jest.setSystemTime(new Date('2026-11-17T16:00:00.000Z'));

      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Los_Angeles',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      let releaseFirstPendingLookup: (() => void) | null = null;
      const firstPendingGate = new Promise<Notifications.NotificationRequest[]>(
        (resolve) => {
          releaseFirstPendingLookup = () => resolve([]);
        }
      );

      mockGetAllScheduled
        .mockImplementationOnce(() => firstPendingGate)
        .mockResolvedValue([]);

      const med = buildMedication({
        schedules: [buildSchedule({ time_of_day: '17:15:00' })],
      });

      const first = reconcileMedicationReminders([med], [], { active: true });
      // Two calls arrive while the first is mid-await and the timezone shifts to CST;
      // they coalesce into a single trailing run using the latest entries and CST.
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Chicago',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
      const second = reconcileMedicationReminders([med], [], { active: true });
      const third = reconcileMedicationReminders(
        [med],
        [
          buildEntry({
            entry_date: '2026-11-17',
            status: 'taken',
          }),
        ],
        { active: true }
      );

      releaseFirstPendingLookup?.();
      await Promise.all([first, second, third]);

      // 3 overlapping calls collapse to 2 sequential passes (never 3, never dropped).
      expect(mockGetAllScheduled).toHaveBeenCalledTimes(2);

      // The trailing pass scheduled future days in America/Chicago (23:15Z) rather
      // than America/Los_Angeles (01:15Z), and respected the logged 2026-11-17 entry.
      const lastCallTrigger = (
        mockSchedule.mock.calls.at(-1)?.[0].trigger as { date: Date }
      ).date;
      expect(lastCallTrigger.toISOString()).toBe('2026-11-23T23:15:00.000Z');

      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });

    it('still drains a queued reconciliation pass when an earlier in-flight pass rejects', async () => {
      let rejectFirstLookup: ((err: Error) => void) | null = null;
      const firstLookupGate = new Promise<Notifications.NotificationRequest[]>(
        (_resolve, reject) => {
          rejectFirstLookup = reject;
        }
      );

      mockGetAllScheduled
        .mockImplementationOnce(() => firstLookupGate)
        .mockResolvedValueOnce([
          pendingRequest('existing-med', {
            medicationId: 'med-1',
            key: BASE_KEY,
          }),
        ]);

      const first = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      const second = reconcileMedicationReminders([], [], { active: true });

      const [firstOutcome, secondOutcome] = await (async () => {
        const settled = Promise.allSettled([first, second]);
        rejectFirstLookup?.(new Error('lookup failed'));
        return settled;
      })();

      expect(firstOutcome.status).toBe('rejected');
      expect(secondOutcome.status).toBe('fulfilled');
      expect(mockCancel).toHaveBeenCalledWith('existing-med');
    });

    it('runs a queued pass with the scope of the last caller, whichever way it changed', async () => {
      const med2 = buildMedication({
        id: 'med-2',
        schedules: [buildSchedule({ id: 'sched-2', medication_id: 'med-2' })],
      });
      const med2Keys = WINDOW_DATES.flatMap((date) => {
        const key = `med_${date}_med-2_sched-2_09:00`;
        return date === TODAY
          ? [key, `${key}_10`, `${key}_20`, `${key}_30`]
          : [key];
      });

      // One pass runs while two more calls queue; the queued calls collapse
      // into one trailing pass for med-2.
      const med2ScheduledAfter = async (
        earlierActive: boolean,
        lastActive: boolean
      ) => {
        mockSchedule.mockClear();
        let releaseFirstPendingLookup: (() => void) | null = null;
        const firstPendingGate = new Promise<
          Notifications.NotificationRequest[]
        >((resolve) => {
          releaseFirstPendingLookup = () => resolve([]);
        });
        mockGetAllScheduled
          .mockImplementationOnce(() => firstPendingGate)
          .mockResolvedValue([]);

        const running = reconcileMedicationReminders([buildMedication()], [], {
          active: true,
        });
        const earlier = reconcileMedicationReminders([med2], [], {
          active: earlierActive,
        });
        const last = reconcileMedicationReminders([med2], [], {
          active: lastActive,
        });
        releaseFirstPendingLookup?.();
        await Promise.all([running, earlier, last]);

        return scheduledKeys().filter((key) => key.includes('_med-2_'));
      };

      expect(await med2ScheduledAfter(true, false)).toEqual([]);
      expect(await med2ScheduledAfter(false, true)).toEqual(med2Keys);
    });

    it('reloads today entries when a queued batch drains on a later calendar day', async () => {
      const mockGetCalendars = getCalendars as jest.MockedFunction<
        typeof getCalendars
      >;
      const apiMod =
        require('../../src/services/api/medicationsApi') as typeof import('../../src/services/api/medicationsApi');

      useAppPreferencesStore.setState({ medicationReminderRepeats: false });
      // 2026-11-18T06:30:00Z = 2026-11-17 22:30 PST, but 2026-11-18 00:30 CST
      jest.setSystemTime(new Date('2026-11-18T06:30:00.000Z'));
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Los_Angeles',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);

      let releaseFirstPendingLookup: (() => void) | null = null;
      const firstPendingGate = new Promise<Notifications.NotificationRequest[]>(
        (resolve) => {
          releaseFirstPendingLookup = () => resolve([]);
        }
      );

      mockGetAllScheduled
        .mockImplementationOnce(() => firstPendingGate)
        .mockResolvedValue([]);

      const listEntriesSpy = jest
        .spyOn(apiMod, 'listEntries')
        .mockResolvedValue([]);

      const med = buildMedication({
        schedules: [buildSchedule({ time_of_day: '09:00:00' })],
      });
      const yesterdayTaken = buildEntry({
        entry_date: '2026-11-17',
        status: 'taken',
      });

      const first = reconcileMedicationReminders([med], [yesterdayTaken], {
        active: true,
      });
      // Queued while local date is still 2026-11-17 in PST with 2026-11-17's taken entry
      const second = reconcileMedicationReminders([med], [yesterdayTaken], {
        active: true,
      });

      // Before the queued batch drains, the device shifts east to CST (where local date is 2026-11-18)
      mockGetCalendars.mockReturnValue([
        {
          calendar: 'gregory',
          timeZone: 'America/Chicago',
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
      mockSchedule.mockClear();

      releaseFirstPendingLookup?.();
      await Promise.all([first, second]);

      expect(listEntriesSpy).toHaveBeenCalledWith({
        fromDate: '2026-11-18',
        toDate: '2026-11-18',
      });
      const scheduledKeysOnDrain = mockSchedule.mock.calls.map(
        (c) => (c[0].content.data as { key: string }).key
      );
      expect(scheduledKeysOnDrain).toContain(
        'med_2026-11-18_med-1_sched-1_09:00:00'
      );

      listEntriesSpy.mockRestore();
      mockGetCalendars.mockImplementation(() => [
        {
          calendar: 'gregory',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          uses24hourClock: false,
          firstWeekday: 1,
        },
      ]);
    });
  });

  describe('consolidated reminders', () => {
    const med2 = buildMedication({
      id: 'med-2',
      name: 'Lisinopril',
      dose_amount: 10,
      dose_unit: 'mg',
      schedules: [buildSchedule({ id: 'sched-2', medication_id: 'med-2' })],
    });

    const med3 = buildMedication({
      id: 'med-3',
      name: 'Vitamin D3',
      dose_amount: 1000,
      dose_unit: 'IU',
      schedules: [buildSchedule({ id: 'sched-3', medication_id: 'med-3' })],
    });

    const med4 = buildMedication({
      id: 'med-4',
      name: 'Aspirin',
      dose_amount: 81,
      dose_unit: 'mg',
      schedules: [buildSchedule({ id: 'sched-4', medication_id: 'med-4' })],
    });

    const med5 = buildMedication({
      id: 'med-5',
      name: 'Omega 3',
      dose_amount: 1000,
      dose_unit: 'mg',
      schedules: [buildSchedule({ id: 'sched-5', medication_id: 'med-5' })],
    });

    it('consolidates multiple medications due at the same time into a single notification', async () => {
      await reconcileMedicationReminders([buildMedication(), med2], [], {
        active: true,
      });

      // 1 base + 3 repeats today + 6 days lookahead = 10 calls (instead of 20)
      expect(mockSchedule).toHaveBeenCalledTimes(10);

      const firstCall = mockSchedule.mock.calls[0][0];
      expect(firstCall.content.title).toBe('Medication reminder');
      expect(firstCall.content.categoryIdentifier).toBe(
        'medication-reminder-group'
      );
      expect(firstCall.content.body).toBe(
        'Scheduled doses: Metformin (500 mg), Lisinopril (10 mg)'
      );
      expect(firstCall.content.data?.isGroup).toBe('true');
      expect(JSON.parse(firstCall.content.data?.doses ?? '[]')).toEqual([
        { medicationId: 'med-1', scheduleId: 'sched-1' },
        { medicationId: 'med-2', scheduleId: 'sched-2' },
      ]);
    });

    it('uses overflow formatting when more than 3 medications are due at the same time', async () => {
      await reconcileMedicationReminders(
        [buildMedication(), med2, med3, med4, med5],
        [],
        { active: true }
      );

      const firstCall = mockSchedule.mock.calls[0][0];
      expect(firstCall.content.body).toBe(
        'Scheduled doses: Metformin (500 mg), Lisinopril (10 mg), Vitamin D3 (1000 IU), and 2 more'
      );
    });

    it('uses pluralized generic body when hideNames is true', async () => {
      useAppPreferencesStore.setState({ medicationReminderHideNames: true });

      await reconcileMedicationReminders([buildMedication(), med2], [], {
        active: true,
      });

      const firstCall = mockSchedule.mock.calls[0][0];
      expect(firstCall.content.body).toBe('You have 2 scheduled doses');
      expect(firstCall.content.data?.hideNames).toBe('true');
    });

    it('schedules separate notifications when consolidate preference is disabled', async () => {
      useAppPreferencesStore.setState({
        medicationReminderConsolidate: false,
        medicationReminderRepeats: false,
      });

      await reconcileMedicationReminders([buildMedication(), med2], [], {
        active: true,
      });

      // 7 days * 2 medications = 14 notifications
      expect(mockSchedule).toHaveBeenCalledTimes(14);
      for (const call of mockSchedule.mock.calls) {
        expect(call[0].content.categoryIdentifier).toBe('medication-reminder');
        expect(call[0].content.data?.isGroup).toBeUndefined();
      }
    });

    it('cancels group reminder and schedules single reminder when one dose is logged mid-day', async () => {
      const groupKey = 'med_group_2026-07-28_09:00_med-1:sched-1_med-2:sched-2';
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('group-notif', {
          medicationId: 'med-1',
          key: groupKey,
          baseKey: groupKey,
        }),
      ]);

      await reconcileMedicationReminders(
        [buildMedication(), med2],
        [
          buildEntry({
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            status: 'taken',
          }),
        ],
        { active: true }
      );

      // The old group notification was cancelled
      expect(mockCancel).toHaveBeenCalledWith('group-notif');

      // The remaining dose (med-2) is now scheduled as a single reminder
      const singleCall = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.medicationId === 'med-2'
      );
      expect(singleCall).toBeDefined();
      expect(singleCall?.[0].content.categoryIdentifier).toBe(
        'medication-reminder'
      );
      expect(singleCall?.[0].content.body).toBe(
        'Scheduled dose: Lisinopril (10 mg)'
      );
    });

    it('cancels all reminders when all doses in the slot are logged', async () => {
      const groupKey = 'med_group_2026-07-28_09:00_med-1:sched-1_med-2:sched-2';
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('group-notif', {
          medicationId: 'med-1',
          key: groupKey,
          baseKey: groupKey,
        }),
      ]);

      await reconcileMedicationReminders(
        [buildMedication(), med2],
        [
          buildEntry({
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            status: 'taken',
          }),
          buildEntry({
            id: 'entry-2',
            medication_id: 'med-2',
            schedule_id: 'sched-2',
            status: 'taken',
          }),
        ],
        { active: true }
      );

      expect(mockCancel).toHaveBeenCalledWith('group-notif');
      const todayScheduled = mockSchedule.mock.calls.filter((c) =>
        (c[0].content.data?.key as string)?.includes(TODAY)
      );
      expect(todayScheduled).toHaveLength(0);
    });

    it('dismisses already-delivered notifications from the tray when a dose is logged', async () => {
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'delivered-base',
            content: {
              data: {
                medicationId: 'med-1',
                key: BASE_KEY,
                baseKey: BASE_KEY,
              },
            },
          },
        },
        {
          request: {
            identifier: 'delivered-repeat-10',
            content: {
              data: {
                medicationId: 'med-1',
                key: `${BASE_KEY}_10`,
                baseKey: BASE_KEY,
              },
            },
          },
        },
      ]);

      await reconcileMedicationReminders([buildMedication()], [buildEntry()], {
        active: true,
      });

      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'delivered-base'
      );
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'delivered-repeat-10'
      );
    });

    it('dismisses presented medication reminders when notification permission is not granted', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as never);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'delivered-med',
            content: { data: { medicationId: 'med-1' } },
          },
        },
        {
          request: {
            identifier: 'delivered-other',
            content: { data: { other: 'true' } },
          },
        },
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'delivered-med'
      );
      expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalledWith(
        'delivered-other'
      );
    });

    it('reloads today entries when flushPendingMedicationNotificationActions processes a queued action', async () => {
      const handlerMod =
        require('../../src/services/medicationNotificationHandler') as typeof import('../../src/services/medicationNotificationHandler');
      const apiMod =
        require('../../src/services/api/medicationsApi') as typeof import('../../src/services/api/medicationsApi');

      const flushSpy = jest
        .spyOn(handlerMod, 'flushPendingMedicationNotificationActions')
        .mockResolvedValueOnce(true);
      const listEntriesSpy = jest
        .spyOn(apiMod, 'listEntries')
        .mockResolvedValueOnce([buildEntry()]);

      // Pass stale empty entries snapshot; reloaded entries include today's logged dose
      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(flushSpy).toHaveBeenCalledTimes(1);
      expect(listEntriesSpy).toHaveBeenCalledWith({
        fromDate: TODAY,
        toDate: TODAY,
      });

      // Today's base + repeat reminders should NOT be scheduled since reloaded entries show the dose is logged
      const scheduledKeys = mockSchedule.mock.calls.map(
        (c) => (c[0].content.data as { key: string }).key
      );
      expect(scheduledKeys).not.toContain(BASE_KEY);

      flushSpy.mockRestore();
      listEntriesSpy.mockRestore();
    });

    it('reloads entries on a queued trailing pass when an earlier pass in the same drain flushed a pending action', async () => {
      const handlerMod =
        require('../../src/services/medicationNotificationHandler') as typeof import('../../src/services/medicationNotificationHandler');
      const apiMod =
        require('../../src/services/api/medicationsApi') as typeof import('../../src/services/api/medicationsApi');

      let releaseFirstPendingLookup: (() => void) | null = null;
      const firstPendingGate = new Promise<Notifications.NotificationRequest[]>(
        (resolve) => {
          releaseFirstPendingLookup = () => resolve([]);
        }
      );

      mockGetAllScheduled
        .mockImplementationOnce(() => firstPendingGate)
        .mockResolvedValue([]);

      const flushSpy = jest
        .spyOn(handlerMod, 'flushPendingMedicationNotificationActions')
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      const listEntriesSpy = jest
        .spyOn(apiMod, 'listEntries')
        .mockResolvedValue([buildEntry()]);

      const first = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });
      // Overlapping call arrives with stale empty entries before query refetch completes
      const second = reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      releaseFirstPendingLookup?.();
      await Promise.all([first, second]);

      expect(flushSpy).toHaveBeenCalledTimes(2);
      expect(listEntriesSpy).toHaveBeenCalledTimes(2);
      const allScheduledKeys = mockSchedule.mock.calls.map(
        (c) => (c[0].content.data as { key: string }).key
      );
      expect(allScheduledKeys).not.toContain(BASE_KEY);

      flushSpy.mockRestore();
      listEntriesSpy.mockRestore();
    });

    it('still cancels and dismisses medication reminders when disabled even if action flush triggers while offline', async () => {
      const handlerMod =
        require('../../src/services/medicationNotificationHandler') as typeof import('../../src/services/medicationNotificationHandler');
      const apiMod =
        require('../../src/services/api/medicationsApi') as typeof import('../../src/services/api/medicationsApi');

      const flushSpy = jest
        .spyOn(handlerMod, 'flushPendingMedicationNotificationActions')
        .mockResolvedValueOnce(true);
      const listEntriesSpy = jest
        .spyOn(apiMod, 'listEntries')
        .mockRejectedValueOnce(new Error('offline'));

      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('existing-med', {
          medicationId: 'med-1',
          key: BASE_KEY,
        }),
      ]);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'delivered-med',
            content: { data: { medicationId: 'med-1' } },
          },
        },
      ]);

      await reconcileMedicationReminders([], [], { active: true });

      expect(mockCancel).toHaveBeenCalledWith('existing-med');
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'delivered-med'
      );
      expect(listEntriesSpy).not.toHaveBeenCalled();

      flushSpy.mockRestore();
      listEntriesSpy.mockRestore();
    });

    it('preserves an active snoozed reminder for an unlogged dose without rescheduling its base or repeat slots', async () => {
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('leftover-repeat', {
          medicationId: 'med-1',
          key: `${BASE_KEY}_20`,
          baseKey: BASE_KEY,
        }),
        pendingRequest('snoozed-1', {
          medicationId: 'med-1',
          key: `${BASE_KEY}_snooze_12345`,
          baseKey: BASE_KEY,
          isSnoozed: 'true',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).not.toHaveBeenCalledWith('snoozed-1');
      expect(mockCancel).toHaveBeenCalledWith('leftover-repeat');
      expect(scheduledKeys()).toEqual(WINDOW_DATES.slice(1).map(baseKeyFor));
    });

    it('cancels a pending snoozed reminder once its dose is logged', async () => {
      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('snoozed-1', {
          medicationId: 'med-1',
          key: `${BASE_KEY}_snooze_12345`,
          baseKey: BASE_KEY,
          isSnoozed: 'true',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication()], [buildEntry()], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('snoozed-1');
    });

    it('does not reschedule future repeat slots after a snoozed reminder has already fired and is only in presented notifications', async () => {
      const pastBaseKey = `med_${TODAY}_med-1_sched-1_07:55`;
      mockGetAllScheduled.mockResolvedValue([]);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'delivered-snooze',
            content: {
              data: {
                medicationId: 'med-1',
                key: `${pastBaseKey}_snooze_12345`,
                baseKey: pastBaseKey,
                isSnoozed: 'true',
              },
            },
          },
        },
      ]);

      await reconcileMedicationReminders(
        [
          buildMedication({
            schedules: [buildSchedule({ time_of_day: '07:55' })],
          }),
        ],
        [],
        { active: true }
      );

      const keys = scheduledKeys();
      expect(keys).not.toContain(`${pastBaseKey}_10`);
      expect(keys).not.toContain(`${pastBaseKey}_20`);
      expect(keys).not.toContain(`${pastBaseKey}_30`);
      expect(keys.every((k) => !k.startsWith(pastBaseKey))).toBe(true);
    });

    it('retains a cross-day grouped snooze while at least one represented dose is unlogged, then cancels it once all represented doses are logged', async () => {
      const apiMod =
        require('../../src/services/api/medicationsApi') as typeof import('../../src/services/api/medicationsApi');
      const yesterday = '2026-07-27';
      const crossDayGroupKey = `med_group_${yesterday}_23:50_med-1:sched-1_med-2:sched-2`;
      const snoozedRequest = pendingRequest('cross-day-group-snooze', {
        medicationId: 'med-1',
        scheduleId: 'sched-1',
        entryDate: yesterday,
        key: `${crossDayGroupKey}_snooze_99999`,
        baseKey: crossDayGroupKey,
        isGroup: 'true',
        isSnoozed: 'true',
        doses: JSON.stringify([
          { medicationId: 'med-1', scheduleId: 'sched-1' },
          { medicationId: 'med-2', scheduleId: 'sched-2' },
        ]),
      });

      mockGetAllScheduled.mockResolvedValue([snoozedRequest]);

      // First run after midnight: med-1 is taken on yesterday, med-2 is still unlogged
      const listEntriesSpy = jest
        .spyOn(apiMod, 'listEntries')
        .mockResolvedValueOnce([
          buildEntry({
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: yesterday,
            status: 'taken',
          }),
        ]);

      await reconcileMedicationReminders([buildMedication(), med2], [], {
        active: true,
      });

      expect(listEntriesSpy).toHaveBeenCalledWith({
        fromDate: yesterday,
        toDate: yesterday,
      });
      expect(mockCancel).not.toHaveBeenCalledWith('cross-day-group-snooze');

      // Second run after midnight: both med-1 and med-2 have terminal entries for yesterday
      mockCancel.mockClear();
      listEntriesSpy.mockResolvedValueOnce([
        buildEntry({
          medication_id: 'med-1',
          schedule_id: 'sched-1',
          entry_date: yesterday,
          status: 'taken',
        }),
        buildEntry({
          id: 'entry-2',
          medication_id: 'med-2',
          schedule_id: 'sched-2',
          entry_date: yesterday,
          status: 'skipped',
        }),
      ]);

      await reconcileMedicationReminders([buildMedication(), med2], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('cross-day-group-snooze');
      listEntriesSpy.mockRestore();
    });

    it('retains a same-day grouped snooze when one of its doses is logged, then cancels it once all represented doses are logged', async () => {
      const sameDayGroupKey = `med_group_${TODAY}_07:50_med-1:sched-1_med-2:sched-2`;
      const remainingSingleKey = `med_${TODAY}_med-2_sched-2_07:50`;
      const snoozedRequest = pendingRequest('same-day-group-snooze', {
        medicationId: 'med-1',
        scheduleId: 'sched-1',
        entryDate: TODAY,
        key: `${sameDayGroupKey}_snooze_${Date.now() + 900_000}`,
        baseKey: sameDayGroupKey,
        isGroup: 'true',
        isSnoozed: 'true',
        doses: JSON.stringify([
          { medicationId: 'med-1', scheduleId: 'sched-1' },
          { medicationId: 'med-2', scheduleId: 'sched-2' },
        ]),
      });

      const pastMed1 = buildMedication({
        id: 'med-1',
        schedules: [buildSchedule({ id: 'sched-1', time_of_day: '07:50' })],
      });
      const pastMed2 = buildMedication({
        id: 'med-2',
        name: 'Lisinopril',
        schedules: [
          buildSchedule({
            id: 'sched-2',
            medication_id: 'med-2',
            time_of_day: '07:50',
          }),
        ],
      });

      mockGetAllScheduled.mockResolvedValue([snoozedRequest]);

      // One dose (med-1) in the snoozed group is logged; med-2 remains unlogged.
      await reconcileMedicationReminders(
        [pastMed1, pastMed2],
        [
          buildEntry({
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: TODAY,
            status: 'taken',
          }),
        ],
        { active: true }
      );

      expect(mockCancel).not.toHaveBeenCalledWith('same-day-group-snooze');
      // The remaining dose (med-2) is covered by the retained group snooze, so
      // no duplicate repeat notifications for med-2 are scheduled for today.
      expect(
        scheduledKeys().some((k) => k.startsWith(remainingSingleKey))
      ).toBe(false);

      // Once med-2 is also logged, the grouped snooze is cancelled.
      mockCancel.mockClear();
      await reconcileMedicationReminders(
        [pastMed1, pastMed2],
        [
          buildEntry({
            medication_id: 'med-1',
            schedule_id: 'sched-1',
            entry_date: TODAY,
            status: 'taken',
          }),
          buildEntry({
            id: 'entry-2',
            medication_id: 'med-2',
            schedule_id: 'sched-2',
            entry_date: TODAY,
            status: 'taken',
          }),
        ],
        { active: true }
      );

      expect(mockCancel).toHaveBeenCalledWith('same-day-group-snooze');
    });

    it('replaces pending and delivered named snoozed reminders with generic copy when hideNames is enabled', async () => {
      useAppPreferencesStore.setState({ medicationReminderHideNames: true });
      const snoozeFireAt = new Date('2026-07-28T09:45:00');
      const snoozeKey = `${BASE_KEY}_snooze_${snoozeFireAt.getTime()}`;

      mockGetAllScheduled.mockResolvedValue([
        {
          identifier: 'named-snooze',
          content: {
            title: 'Medication reminder',
            body: 'Scheduled dose: Metformin (500 mg)',
            data: {
              medicationId: 'med-1',
              scheduleId: 'sched-1',
              entryDate: TODAY,
              key: snoozeKey,
              baseKey: BASE_KEY,
              isSnoozed: 'true',
              hideNames: 'false',
              locale: 'en',
            },
          } as unknown as Notifications.NotificationContent,
          trigger: {
            type: 'date',
            value: snoozeFireAt.getTime(),
          } as unknown as Notifications.NotificationTrigger,
        },
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(mockCancel).toHaveBeenCalledWith('named-snooze');
      const rebuiltSnooze = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.key === snoozeKey
      );
      expect(rebuiltSnooze).toBeDefined();
      expect(rebuiltSnooze?.[0].content.body).toBe('You have a scheduled dose');
      expect(rebuiltSnooze?.[0].content.data).toEqual(
        expect.objectContaining({
          key: snoozeKey,
          baseKey: BASE_KEY,
          isSnoozed: 'true',
          hideNames: 'true',
        })
      );
      expect(rebuiltSnooze?.[0].trigger).toEqual(
        expect.objectContaining({
          date: snoozeFireAt,
        })
      );
      expect(scheduledKeys()).not.toContain(`${BASE_KEY}_10`);

      // Also verify an already-delivered (presented) named snooze is dismissed and re-posted with generic copy
      mockSchedule.mockClear();
      mockGetAllScheduled.mockResolvedValue([]);
      (
        Notifications.getPresentedNotificationsAsync as jest.Mock
      ).mockResolvedValue([
        {
          request: {
            identifier: 'delivered-named-snooze',
            content: {
              title: 'Medication reminder',
              body: 'Scheduled dose: Metformin (500 mg)',
              data: {
                medicationId: 'med-1',
                scheduleId: 'sched-1',
                entryDate: TODAY,
                key: snoozeKey,
                baseKey: BASE_KEY,
                isSnoozed: 'true',
                hideNames: 'false',
                locale: 'en',
              },
            },
          },
        },
      ]);

      await reconcileMedicationReminders([buildMedication()], [], {
        active: true,
      });

      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'delivered-named-snooze'
      );
      const repostedSnooze = mockSchedule.mock.calls.find(
        (c) => c[0].content.data?.baseKey === BASE_KEY
      );
      expect(repostedSnooze).toBeDefined();
      expect(repostedSnooze?.[0].content.body).toBe(
        'You have a scheduled dose'
      );
      expect(repostedSnooze?.[0].content.data).toEqual(
        expect.objectContaining({
          baseKey: BASE_KEY,
          isSnoozed: 'true',
          hideNames: 'true',
        })
      );
    });

    it('cancels and drops a snoozed reminder whose medication does not belong to the active account', async () => {
      const AsyncStorage =
        require('@react-native-async-storage/async-storage') as {
          setItem: (k: string, v: string) => Promise<void>;
          getItem: (k: string) => Promise<string | null>;
        };
      const yesterday = '2026-07-27';
      const foreignBaseKey = `med_${yesterday}_other-med_other-sched_23:50`;

      await AsyncStorage.setItem(
        'snoozed_medication_reminders',
        JSON.stringify([
          {
            baseKey: foreignBaseKey,
            entryDate: yesterday,
            doses: [{ medicationId: 'other-med', scheduleId: 'other-sched' }],
          },
        ])
      );

      mockGetAllScheduled.mockResolvedValue([
        pendingRequest('foreign-snooze', {
          medicationId: 'other-med',
          scheduleId: 'other-sched',
          entryDate: yesterday,
          key: `${foreignBaseKey}_snooze_${Date.now() + 600_000}`,
          baseKey: foreignBaseKey,
          isSnoozed: 'true',
        }),
      ]);

      await reconcileMedicationReminders(
        [buildMedication({ id: 'med-1' })],
        [],
        { active: true }
      );

      expect(mockCancel).toHaveBeenCalledWith('foreign-snooze');
      const remaining = await AsyncStorage.getItem(
        'snoozed_medication_reminders'
      );
      expect(JSON.parse(remaining ?? '[]')).toEqual([]);
    });
  });
});
