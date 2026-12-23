import { applyWidgetDoseResults } from '../../src/services/widgetDoseResults';
import {
  enqueuePendingAction,
  retryPendingMedicationActions,
} from '../../src/services/medicationNotificationHandler';
import {
  acknowledgeWidgetDoseResults,
  readWidgetDoseResults,
  type WidgetDoseResult,
} from '../../src/services/trackerWidgetStorage';

jest.mock('../../src/services/medicationNotificationHandler', () => ({
  enqueuePendingAction: jest.fn(),
  retryPendingMedicationActions: jest.fn(),
}));
jest.mock('../../src/services/trackerWidgetStorage', () => ({
  readWidgetDoseResults: jest.fn(),
  acknowledgeWidgetDoseResults: jest.fn(),
}));

const result = (id: string, logged: boolean): WidgetDoseResult => ({
  id,
  medicationId: `med-${id}`,
  scheduleId: 'sched',
  entryDate: '2026-12-22',
  userId: 'user-1',
  serverId: 'server-1',
  takenAt: '2026-12-22T08:00:00.000Z',
  logged,
});

const read = jest.mocked(readWidgetDoseResults);
const enqueue = jest.mocked(enqueuePendingAction);

describe('applyWidgetDoseResults', () => {
  beforeEach(() => jest.clearAllMocks());

  it('queues only the dose the widget could not log, then retries', async () => {
    read.mockResolvedValue([result('a', true), result('b', false)]);
    enqueue.mockResolvedValue(true);

    await applyWidgetDoseResults();

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'taken',
        doses: [{ medicationId: 'med-b', scheduleId: 'sched' }],
        serverId: 'server-1',
        takenAt: '2026-12-22T08:00:00.000Z',
      })
    );
    expect(acknowledgeWidgetDoseResults).toHaveBeenCalledWith(['a', 'b']);
    expect(retryPendingMedicationActions).toHaveBeenCalled();
  });

  it('keeps a dose it could not store for next time', async () => {
    read.mockResolvedValue([result('b', false)]);
    enqueue.mockResolvedValue(false);

    await applyWidgetDoseResults();

    expect(acknowledgeWidgetDoseResults).toHaveBeenCalledWith([]);
    expect(retryPendingMedicationActions).not.toHaveBeenCalled();
  });
});
