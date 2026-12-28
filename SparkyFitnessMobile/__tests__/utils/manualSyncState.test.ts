import { manualSyncItemState } from '../../src/utils/manualSyncState';

const NOW = Date.parse('2026-12-15T12:00:00.000Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

describe('manualSyncItemState', () => {
  it('is idle with no time when nothing has synced', () => {
    expect(manualSyncItemState(undefined, [])).toEqual({
      status: 'idle',
      syncedAt: null,
    });
  });

  it('reads running first', () => {
    expect(
      manualSyncItemState({ running: true, lastSuccessAt: NOW - 5000 }, [])
    ).toEqual({ status: 'running', syncedAt: NOW - 5000 });
  });

  it('shows the phone result as a badge while it is the latest thing that happened', () => {
    expect(
      manualSyncItemState(
        {
          lastAt: NOW - 1000,
          lastStatus: 'partial',
          lastSuccessAt: NOW - 1000,
        },
        [iso(60000)]
      )
    ).toEqual({ status: 'partial', syncedAt: NOW - 1000 });
  });

  it('shows the time of a sync from the web or the background without a badge', () => {
    expect(
      manualSyncItemState(
        { lastAt: NOW - 600000, lastStatus: 'ok', lastSuccessAt: NOW - 600000 },
        [iso(30000)]
      )
    ).toEqual({ status: 'idle', syncedAt: NOW - 30000 });
  });

  it('uses the server time when the phone never synced it', () => {
    expect(manualSyncItemState(undefined, [null, iso(120000)])).toEqual({
      status: 'idle',
      syncedAt: NOW - 120000,
    });
  });

  it('takes the newest of several rows of one type', () => {
    expect(
      manualSyncItemState(undefined, [iso(300000), iso(60000), undefined])
        .syncedAt
    ).toBe(NOW - 60000);
  });

  it('keeps the last success time next to a failed result', () => {
    expect(
      manualSyncItemState(
        {
          lastAt: NOW - 1000,
          lastStatus: 'failed',
          lastSuccessAt: NOW - 900000,
        },
        []
      )
    ).toEqual({ status: 'failed', syncedAt: NOW - 900000 });
  });
});
