import * as Notifications from 'expo-notifications';

import {
  cancelBedtimeRemindersForAccountChange,
  syncBedtimeReminders,
} from '../../src/services/bedtimeReminderService';
import { fetchBedtime } from '../../src/services/api/sleepApi';
import { hasNotificationPermission } from '../../src/services/notifications';
import { currentServerId } from '../../src/services/notificationServerScope';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { bedtimeReminderDate } from '../../src/utils/bedtimeReminder';

jest.mock('../../src/services/notifications', () => ({
  hasNotificationPermission: jest.fn(async () => true),
  notificationCopy: (
    _key: string,
    fallback: string,
    values?: { time?: string }
  ) => fallback.replace('{{time}}', values?.time ?? ''),
}));
jest.mock('../../src/services/api/sleepApi', () => ({
  fetchBedtime: jest.fn(),
}));
jest.mock('../../src/services/api/preferencesApi', () => ({
  fetchPreferences: jest.fn(async () => ({ time_format: 'HH:mm' })),
}));
jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: jest.fn(async () => 'server-1'),
}));

const mockSchedule = jest.mocked(Notifications.scheduleNotificationAsync);
const mockCancel = jest.mocked(Notifications.cancelScheduledNotificationAsync);
const mockGetAll = jest.mocked(Notifications.getAllScheduledNotificationsAsync);
const mockFetch = jest.mocked(fetchBedtime);

const answer = (date?: string) =>
  Promise.resolve({
    date: date!,
    suggestedBedtime: '22:15',
    targetBedtime: '22:30',
    wakeTime: '06:30',
    sleepNeedHours: 8,
    settlingMinutes: 20,
    limitApplied: false,
    nightsUsed: 14,
    nightsNeeded: 7,
    reason: 'weekday_wake' as const,
  });

const stored = (date: string, serverId = 'server-1', source = 'suggestion') =>
  ({
    identifier: `bedtime_${date}`,
    content: {
      data: { kind: 'bedtime', date, bedtime: '22:00', source, serverId },
    },
  }) as unknown as Notifications.NotificationRequest;

const fireTimes = () =>
  mockSchedule.mock.calls.map(
    ([request]) => (request.trigger as { date: Date }).date
  );

describe('bedtime reminders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date(2026, 9, 22, 12, 0) });
    jest.mocked(hasNotificationPermission).mockResolvedValue(true);
    jest.mocked(currentServerId).mockResolvedValue('server-1');
    mockGetAll.mockResolvedValue([]);
    mockFetch.mockImplementation(answer);
    useAppPreferencesStore.setState({
      notificationsEnabled: true,
      bedtimeReminderEnabled: true,
      bedtimeReminderLeadMinutes: 30,
      bedtimeReminderSource: 'suggestion',
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('schedules the next three nights, each before its bedtime', async () => {
    await syncBedtimeReminders();

    expect(fireTimes()).toEqual([
      new Date(2026, 9, 22, 21, 45),
      new Date(2026, 9, 23, 21, 45),
      new Date(2026, 9, 24, 21, 45),
    ]);
    expect(mockSchedule.mock.calls[0][0].content.body).toBe(
      'Suggested bedtime tonight: 22:15.'
    );
  });

  it('puts a bedtime after midnight on the next day', () => {
    expect(bedtimeReminderDate('2026-10-22', '00:15', 30)).toEqual(
      new Date(2026, 9, 22, 23, 45)
    );
  });

  it('subtracts the lead from the bedtime instant, whatever the zone', () => {
    const bedtimeAt = new Date(2026, 2, 8, 3, 15).getTime();
    expect(bedtimeReminderDate('2026-03-07', '03:15', 30).getTime()).toBe(
      bedtimeAt - 30 * 60_000
    );
  });

  it('can follow the bedtime in settings instead', async () => {
    useAppPreferencesStore.setState({ bedtimeReminderSource: 'target' });
    await syncBedtimeReminders();

    expect(fireTimes()[0]).toEqual(new Date(2026, 9, 22, 22, 0));
    expect(mockSchedule.mock.calls[0][0].content.body).toBe(
      'The bedtime in your settings is 22:30.'
    );
  });

  it.each([
    ['the reminder', { bedtimeReminderEnabled: false }],
    ['all notifications', { notificationsEnabled: false }],
  ])('only cancels when %s is off', async (_name, state) => {
    useAppPreferencesStore.setState(state);
    mockGetAll.mockResolvedValue([stored('2026-10-22')]);
    await syncBedtimeReminders();

    expect(mockCancel).toHaveBeenCalledWith('bedtime_2026-10-22');
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('applies a new lead time to the stored nights while offline', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    useAppPreferencesStore.setState({ bedtimeReminderLeadMinutes: 60 });
    mockGetAll.mockResolvedValue([stored('2026-10-22')]);
    await syncBedtimeReminders();

    expect(fireTimes()).toEqual([new Date(2026, 9, 22, 21, 0)]);
  });

  it('drops another server’s nights while offline', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    mockGetAll.mockResolvedValue([stored('2026-10-22', 'server-2')]);
    await syncBedtimeReminders();

    expect(mockCancel).toHaveBeenCalledWith('bedtime_2026-10-22');
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('schedules nothing when the account changes during the read', async () => {
    mockFetch.mockImplementation((date) => {
      bumpAccountGeneration();
      return answer(date);
    });
    await syncBedtimeReminders();

    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('cancels on an account change', async () => {
    mockGetAll.mockResolvedValue([stored('2026-10-22')]);
    await cancelBedtimeRemindersForAccountChange();

    expect(mockCancel).toHaveBeenCalledWith('bedtime_2026-10-22');
  });
});
