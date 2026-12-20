import * as Notifications from 'expo-notifications';
import type { RoutineItem } from '@workspace/shared';

import { reconcileRoutineReminders } from '../../src/services/routineReminderService';
import { ROUTINE_REMINDER_KIND } from '../../src/utils/routineReminders';
import { __resetAlarmRearmForTests } from '../../src/services/reminderRearm';

jest.mock('../../src/services/notifications', () => ({
  ensureRoutineChannel: jest.fn(async () => undefined),
  hasNotificationPermission: jest.fn(async () => true),
  notificationCopy: (
    _key: string,
    fallback: string,
    options?: Record<string, unknown>
  ) => {
    if (!options) return fallback;
    return fallback.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
      token in options ? String(options[token]) : `{{${token}}}`
    );
  },
  ROUTINE_CHANNEL_ID: 'routines',
}));
jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: jest.fn(async () => 'server-1'),
}));

const mockSchedule = jest.mocked(Notifications.scheduleNotificationAsync);
const mockCancel = jest.mocked(Notifications.cancelScheduledNotificationAsync);
const mockGetAllScheduled = jest.mocked(
  Notifications.getAllScheduledNotificationsAsync
);
const mockGetPresented = jest.mocked(
  Notifications.getPresentedNotificationsAsync
);
const mockDismiss = jest.mocked(Notifications.dismissNotificationAsync);

const routine = (over: Partial<RoutineItem> = {}): RoutineItem => ({
  id: 'r1',
  name: 'Brush teeth',
  display_name: 'Brush teeth',
  routine_group: null,
  notes: null,
  schedule_type: 'daily',
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: ['08:00'],
  due: true,
  done: null,
  streak: 0,
  ...over,
});

describe('reconcileRoutineReminders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllScheduled.mockResolvedValue([]);
    mockGetPresented.mockResolvedValue([]);
    __resetAlarmRearmForTests();
  });

  it('schedules date reminders with the expected identifiers and channel', async () => {
    await reconcileRoutineReminders({
      mode: 'on',
      routines: [routine()],
      today: '2026-12-20',
      now: new Date(2026, 11, 20, 7, 0),
    });

    expect(mockSchedule).toHaveBeenCalledTimes(7);
    const first = mockSchedule.mock.calls[0][0];
    expect(first.identifier).toBe('routine_r1_20261220_0800');
    expect(first.content.data).toEqual(
      expect.objectContaining({
        kind: ROUTINE_REMINDER_KIND,
        routineId: 'r1',
        date: '2026-12-20',
        time: '08:00',
        serverId: 'server-1',
      })
    );
    expect(first.content.title).toBe('Routine reminder');
    expect(first.content.body).toBe('Time for Brush teeth');
    const trigger = first.trigger as { date: Date; channelId: string };
    expect(trigger.channelId).toBe('routines');
    expect(trigger.date.getHours()).toBe(8);
    expect(trigger.date.getMinutes()).toBe(0);
  });

  it('caps the total at 20 reminders', async () => {
    const routines = ['a', 'b', 'c', 'd'].map((id) =>
      routine({ id, reminder_times: ['08:00', '21:00'] })
    );
    await reconcileRoutineReminders({
      mode: 'on',
      routines,
      today: '2026-12-20',
      now: new Date(2026, 11, 20, 7, 0),
    });
    expect(mockSchedule).toHaveBeenCalledTimes(20);
  });

  it('skips past times and today’s remaining times once the routine is done', async () => {
    await reconcileRoutineReminders({
      mode: 'on',
      routines: [routine({ done: true, reminder_times: ['08:00', '21:00'] })],
      today: '2026-12-20',
      now: new Date(2026, 11, 20, 12, 0),
    });

    const identifiers = mockSchedule.mock.calls.map(
      ([options]) => options.identifier
    );
    expect(identifiers).not.toContain('routine_r1_20261220_0800');
    expect(identifiers).not.toContain('routine_r1_20261220_2100');
    expect(identifiers[0]).toBe('routine_r1_20261221_0800');
    expect(identifiers).toHaveLength(12);
  });

  it('cancels only routine reminders when turned off and dismisses shown ones', async () => {
    mockGetAllScheduled.mockResolvedValue([
      {
        identifier: 'routine_r1_20261220_0800',
        content: { data: { kind: ROUTINE_REMINDER_KIND } },
      },
      {
        identifier: 'oral_care_0',
        content: { data: { kind: 'oral-care' } },
      },
    ] as never);
    mockGetPresented.mockResolvedValue([
      {
        request: {
          identifier: 'routine_r1_20261220_0800',
          content: { data: { kind: ROUTINE_REMINDER_KIND } },
        },
      },
      {
        request: {
          identifier: 'other',
          content: { data: { kind: 'other' } },
        },
      },
    ] as never);

    await reconcileRoutineReminders({ mode: 'off', dismissDelivered: true });

    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(mockCancel).toHaveBeenCalledWith('routine_r1_20261220_0800');
    expect(mockDismiss).toHaveBeenCalledTimes(1);
    expect(mockDismiss).toHaveBeenCalledWith('routine_r1_20261220_0800');
    expect(mockSchedule).not.toHaveBeenCalled();
  });
});
