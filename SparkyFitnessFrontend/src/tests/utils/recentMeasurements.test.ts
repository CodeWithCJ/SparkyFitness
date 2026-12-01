import { sortRecentMeasurements } from '@/utils/recentMeasurements';
import type { CombinedMeasurement } from '@/types/checkin';

const row = (
  id: string,
  entry_date: string,
  entry_timestamp: string
): CombinedMeasurement => ({
  id,
  entry_date,
  entry_hour: null,
  entry_timestamp,
  value: 1,
  type: 'custom',
  display_name: id,
});

// The user's timezone is UTC in these tests.
const timeOfDay = (timestamp: string) => timestamp.slice(11, 19);

describe('sortRecentMeasurements', () => {
  it('orders by day, not by when the row was last written', () => {
    const synced = '2026-06-25T09:15:00Z';
    const sorted = sortRecentMeasurements(
      [
        row('older day', '2026-06-20', synced),
        row('newer day', '2026-06-23', '2026-06-23T07:00:00Z'),
      ],
      timeOfDay
    );

    expect(sorted.map((m) => m.id)).toEqual(['newer day', 'older day']);
  });

  it('orders a day by the time each row shows, not when it was saved', () => {
    const sorted = sortRecentMeasurements(
      [
        // Both backdated to the 20th: the 08:00 one was saved a day later.
        row('saved next morning', '2026-06-20', '2026-06-21T08:00:00Z'),
        row('saved that evening', '2026-06-20', '2026-06-20T18:00:00Z'),
      ],
      timeOfDay
    );

    expect(sorted.map((m) => m.id)).toEqual([
      'saved that evening',
      'saved next morning',
    ]);
  });

  it('puts a row without a valid time last within its day', () => {
    const sorted = sortRecentMeasurements(
      [
        row('no time', '2026-06-20', ''),
        row('timed', '2026-06-20', '2026-06-20T06:00:00Z'),
      ],
      timeOfDay
    );

    expect(sorted.map((m) => m.id)).toEqual(['timed', 'no time']);
  });
});
