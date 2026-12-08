import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isToolAvailableReadOnly } from '../ai/mcp/toolAccess.js';
import { OWN_ACCOUNT_ONLY_TOOLS } from '../ai/tools/ownAccountOnlyTools.js';
import { buildProviderSyncTools } from '../ai/tools/providerSyncTools.js';
import externalProviderRepository, {
  type SyncConnection,
} from '../models/externalProviderRepository.js';
import {
  MIN_INTERVAL_MS,
  SYNC_WAIT_MS,
} from '../services/providerSyncNowService.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

const sync = vi.hoisted(() => ({
  garmin: vi.fn(),
  hevyScheduled: vi.fn(),
  hevyNow: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/providerSyncScheduler.js', () => ({
  PROVIDER_SYNC_CONFIGS: [
    { name: 'Garmin', types: ['garmin'], sync: sync.garmin },
    {
      name: 'Hevy',
      types: ['hevy'],
      sync: sync.hevyScheduled,
      syncNow: sync.hevyNow,
    },
  ],
}));
vi.mock('../models/externalProviderRepository.js', () => ({
  default: {
    getSyncConnections: vi.fn(),
    claimProviderSyncRows: vi.fn(),
    releaseProviderSyncRows: vi.fn(),
    renewProviderSyncRows: vi.fn(),
  },
}));

const tools = buildProviderSyncTools('user-1', 'America/New_York');
const run = (args: Record<string, unknown> = {}) =>
  tools.sparky_sync_providers.execute!(args, toolOpts) as Promise<string>;

let rows: SyncConnection[] = [];
let nextId = 0;

// Columns and error text a result must never carry, each marked SECRET.
function connect(providerType: string, lastSyncAt: string | null = null) {
  const row = {
    id: `row-${++nextId}`,
    user_id: 'user-1',
    provider_type: providerType,
    is_active: true,
    sync_frequency: 'manual',
    last_sync_at: lastSyncAt,
    provider_name: 'SECRET-connection-name',
    external_user_id: 'SECRET-external-id',
    encrypted_access_token: 'SECRET-access-token',
    encrypted_refresh_token: 'SECRET-refresh-token',
    base_url: 'https://example.invalid/api?key=SECRET-url-key',
  };
  rows.push(row);
  return row;
}

const succeed = async (provider: { id: string }) => {
  const row = rows.find((candidate) => candidate.id === provider.id)!;
  row.last_sync_at = new Date().toISOString();
};
const fail = async () => {
  throw new Error(
    '401 for https://example.invalid/?token=SECRET-error-token refresh=SECRET-error-refresh'
  );
};

function expectNothingPrivate(text: string) {
  expect(text).not.toMatch(/SECRET|https?:|row-\d|user-1/);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2030-01-10T18:00:00Z'));
  rows = [];
  vi.mocked(externalProviderRepository.getSyncConnections).mockImplementation(
    async (_userId, types) =>
      rows
        .filter((row) => types.includes(row.provider_type))
        .map((row) => ({ ...row }))
  );
  vi.mocked(
    externalProviderRepository.claimProviderSyncRows
  ).mockImplementation(async (target) => ({
    matched: 1,
    claimedIds: 'providerId' in target ? [target.providerId] : [],
  }));
  sync.garmin.mockImplementation(succeed);
  sync.hevyNow.mockImplementation(succeed);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sparky_sync_providers', () => {
  it('is withheld from read-only API keys and from family accounts', () => {
    expect(isToolAvailableReadOnly('sparky_sync_providers')).toBe(false);
    expect(OWN_ACCOUNT_ONLY_TOOLS.has('sparky_sync_providers')).toBe(true);
  });

  it('syncs every connected provider under its own claim', async () => {
    const garmin = connect('garmin');
    const hevy = connect('hevy');

    const result = await run();

    expect(result).toContain(
      '- Garmin: synced just now. Last successful sync: 2030-01-10 13:00'
    );
    expect(result).toContain('- Hevy: synced just now.');
    expect(sync.hevyNow).toHaveBeenCalledTimes(1);
    expect(sync.hevyScheduled).not.toHaveBeenCalled();
    for (const row of [garmin, hevy]) {
      expect(
        externalProviderRepository.claimProviderSyncRows
      ).toHaveBeenCalledWith(
        { userId: 'user-1', providerId: row.id },
        expect.any(Date),
        expect.any(Number)
      );
    }
    expectNothingPrivate(result);
  });

  it('syncs only the provider it is asked for', async () => {
    connect('garmin');
    connect('hevy');

    const result = await run({ provider: 'hevy' });

    expect(result).toContain('- Hevy: synced just now.');
    expect(result).not.toContain('Garmin');
    expect(sync.garmin).not.toHaveBeenCalled();
  });

  it('reports a failed and an incomplete sync without any provider detail', async () => {
    connect('garmin');
    connect('hevy');
    sync.garmin.mockImplementation(fail);
    sync.hevyNow.mockResolvedValue(undefined);

    const result = await run();

    expect(result).toContain('- Garmin: the sync failed.');
    expect(result).toContain('- Hevy: the sync finished without reading');
    expect(result).toContain('Last successful sync: never');
    expectNothingPrivate(result);

    const later = await run({ check_only: true });
    expect(later).toContain('- Garmin: the sync failed.');
    expectNothingPrivate(later);
  });

  it('hides the cause when the connections cannot be read', async () => {
    vi.mocked(externalProviderRepository.getSyncConnections).mockImplementation(
      fail
    );

    const result = await run();

    expect(result).toMatch(/^Error \[SYNC_FAILED\]/);
    expectNothingPrivate(result);
  });

  it('answers while a long sync carries on, and reports it later', async () => {
    connect('garmin');
    let finish!: () => void;
    sync.garmin.mockImplementation(
      (provider) =>
        new Promise<void>((resolve) => {
          finish = () => void succeed(provider).then(resolve);
        })
    );

    const pending = run();
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
    const result = await pending;

    expect(result).toContain('- Garmin: still syncing in the background.');
    expect(result).toContain('check_only: true');
    expectNothingPrivate(result);
    expect(await run({ check_only: true })).toContain('still syncing');
    expect(await run()).toContain('a sync is already running.');
    expect(sync.garmin).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(await run({ check_only: true })).toContain(
      '- Garmin: no sync requested.'
    );
  });

  it('starts no second sync within the minimum interval', async () => {
    connect('garmin');
    sync.garmin.mockImplementation(fail);
    await run();

    expect(await run()).toContain('synced or tried in the last 5 minutes');
    expect(sync.garmin).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
    await run();
    expect(sync.garmin).toHaveBeenCalledTimes(2);
  });

  it('answers on time, with the times it has, when the last read hangs', async () => {
    connect('garmin');
    connect('hevy');
    let hangListing = false;
    const listConnections = vi
      .mocked(externalProviderRepository.getSyncConnections)
      .getMockImplementation()!;
    vi.mocked(externalProviderRepository.getSyncConnections).mockImplementation(
      (userId, types) =>
        hangListing && types.length > 1
          ? new Promise(() => {})
          : listConnections(userId, types)
    );
    sync.garmin.mockImplementation(async (provider) => {
      await succeed(provider);
      hangListing = true;
    });
    let finishHevy!: () => void;
    sync.hevyNow.mockImplementation(
      (provider) =>
        new Promise<void>((resolve) => {
          finishHevy = () => void succeed(provider).then(resolve);
        })
    );

    let result: string | undefined;
    void run().then((text) => {
      result = text;
    });
    await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);

    expect(result).toContain(
      '- Garmin: synced just now. Last successful sync: 2030-01-10 13:00'
    );
    expect(result).toContain('- Hevy: still syncing in the background.');
    finishHevy();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('starts nothing when a sync finished just before the claim', async () => {
    const garmin = connect('garmin', '2030-01-10T17:00:00Z');
    vi.mocked(
      externalProviderRepository.claimProviderSyncRows
    ).mockImplementation(async () => {
      garmin.last_sync_at = new Date().toISOString();
      return { matched: 1, claimedIds: [garmin.id] };
    });

    expect(await run()).toContain('synced or tried in the last 5 minutes');
    expect(sync.garmin).not.toHaveBeenCalled();
    expect(await run({ check_only: true })).toContain('no sync requested.');
  });

  it('does not credit an earlier sync to this one', async () => {
    const garmin = connect('garmin');
    vi.mocked(
      externalProviderRepository.claimProviderSyncRows
    ).mockImplementation(async () => {
      garmin.last_sync_at = '2030-01-10T17:50:00Z';
      return { matched: 1, claimedIds: [garmin.id] };
    });
    sync.garmin.mockResolvedValue(undefined);

    expect(await run()).toContain(
      '- Garmin: the sync finished without reading'
    );
    expect(sync.garmin).toHaveBeenCalledTimes(1);
  });

  it('leaves an account another sync has claimed alone', async () => {
    connect('garmin');
    vi.mocked(
      externalProviderRepository.claimProviderSyncRows
    ).mockResolvedValue({ matched: 1, claimedIds: [] });

    expect(await run()).toContain('a sync is already running.');
    expect(sync.garmin).not.toHaveBeenCalled();
  });

  it('starts nothing when only checking', async () => {
    connect('garmin', '2030-01-09T12:30:00Z');

    const result = await run({ check_only: true });

    expect(result).toContain(
      '- Garmin: no sync requested. Last successful sync: 2030-01-09 07:30'
    );
    expect(sync.garmin).not.toHaveBeenCalled();
    expectNothingPrivate(result);
  });

  it('says when nothing is connected', async () => {
    expect(await run()).toMatch(/^No connected provider to sync/);
  });

  it.each([{ date: '2029-01-01' }, { provider: 'apple_health' }])(
    'refuses %j without syncing',
    async (args) => {
      connect('garmin');

      expect(await run(args)).toMatch(/^Error \[VALIDATION\]/);
      expect(sync.garmin).not.toHaveBeenCalled();
    }
  );
});
