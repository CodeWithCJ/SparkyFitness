import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { MedicationDetail } from '@workspace/shared';

import { syncRefillReminders } from '../../src/services/refillReminderService';
import { REFILL_REMINDER_KIND } from '../../src/utils/refillReminders';

import { accountGeneration } from '../../src/offline/accountGeneration';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 'server-1'),
}));
jest.mock('../../src/services/notifications', () => ({
  ensureMedicationReminderChannel: jest.fn(),
  hasNotificationPermission: jest.fn(async () => true),
  MEDICATION_REMINDER_CHANNEL_ID: 'medication-reminders',
  notificationCopy: (
    _key: string,
    value: string,
    options?: { name?: string }
  ) => value.replace('{{name}}', options?.name ?? ''),
}));

const mockSchedule = Notifications.scheduleNotificationAsync as jest.Mock;
const mockCancel = Notifications.cancelScheduledNotificationAsync as jest.Mock;
const mockGetAllScheduled =
  Notifications.getAllScheduledNotificationsAsync as jest.Mock;

const med = {
  id: 'med-1',
  name: 'Vitamin D',
  is_active: true,
  is_glp1: false,
  type_id: 'tablet',
  dose_amount: 1,
  dose_unit: 'tablet',
  stock_quantity: 30,
  stock_counted_at: '2026-01-01T00:00:00Z',
  stock_remaining: 2,
  low_stock_threshold: 5,
  schedules: [],
} as unknown as MedicationDetail;

const sync = (over: { active?: boolean; hideNames?: boolean } = {}) =>
  syncRefillReminders({
    medications: [med],
    active: true,
    hideNames: false,
    today: '2026-12-01',
    timezone: 'UTC',
    accountGeneration: accountGeneration(),
    ...over,
  });

describe('refill reminder service', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockGetAllScheduled.mockResolvedValue([]);
    await AsyncStorage.clear();
  });

  it('announces a low medicine once per count', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') });
    await sync();
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][0].content.body).toBe(
      'Time to refill Vitamin D.'
    );

    jest.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    await sync();
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('cancels its reminders when turned off', async () => {
    mockGetAllScheduled.mockResolvedValue([
      {
        identifier: 'refill_med-1',
        content: { data: { kind: REFILL_REMINDER_KIND } },
      },
      { identifier: 'other', content: { data: {} } },
    ]);
    await sync({ active: false });
    expect(mockCancel.mock.calls).toEqual([['refill_med-1']]);
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('announces again when the first one was cancelled before it fired', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') });
    await sync();
    await sync({ active: false });
    jest.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    await sync();
    expect(mockSchedule).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('dismisses a shown reminder that names a medicine once names are hidden', async () => {
    (
      Notifications.getPresentedNotificationsAsync as jest.Mock
    ).mockResolvedValueOnce([
      {
        request: {
          identifier: 'refill_med-1',
          content: { data: { kind: REFILL_REMINDER_KIND } },
        },
      },
    ]);
    await sync({ hideNames: true });
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(
      'refill_med-1'
    );
  });

  it('leaves the name out when names are hidden', async () => {
    await sync({ hideNames: true });
    expect(mockSchedule.mock.calls[0][0].content.body).not.toContain('Vitamin');
  });
});
