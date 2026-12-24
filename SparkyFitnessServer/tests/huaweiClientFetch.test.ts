import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import {
  createHuaweiSession,
  regionalHost,
} from '../integrations/huawei/huaweiClient.js';
import {
  dailyWindows,
  fetchActivityWindow,
  fetchDailyGroups,
  offsetOfDay,
  splitDays,
} from '../integrations/huawei/huaweiFetch.js';

vi.mock('axios', () => ({ default: { request: vi.fn() } }));

const request = vi.mocked(axios.request);
const reply = (
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {}
) => ({ status, data, headers }) as never;
const huaweiError = (status: number, message: string, code = status) =>
  reply(status, { error: { code, message } });

const refresh = vi.fn(async () => 'fresh-token');
const session = () =>
  createHuaweiSession({ accessToken: 'token', clientId: 'app', refresh });

beforeEach(() => {
  request.mockReset();
  refresh.mockClear();
});

describe('regionalHost', () => {
  it('accepts only Huawei Health hosts over https', () => {
    expect(
      regionalHost('https://health-api.cloud.huawei.eu/healthkit/v2/x')
    ).toBe('https://health-api.cloud.huawei.eu');
    for (const bad of [
      'http://health-api.cloud.huawei.eu',
      'https://health-api.cloud.huawei.eu:8443',
      'https://health-api.cloud.huawei.eu.evil.test',
      'https://evil.test',
      'not a url',
    ]) {
      expect(regionalHost(bad)).toBeNull();
    }
  });
});

describe('Huawei session', () => {
  it('repeats a cross-site answer once at the host in Location and keeps it', async () => {
    request
      .mockResolvedValueOnce(
        reply(
          403,
          { error: { code: 121001, message: 'cross site' } },
          { location: 'https://health-api.cloud.huawei.eu/healthkit/v2/x' }
        )
      )
      .mockResolvedValue(reply(200, { ok: true }));
    const huawei = session();
    await huawei.post('/x', {});
    await huawei.post('/x', {});
    expect(request.mock.calls.map(([config]) => config.url)).toEqual([
      'https://health-api.cloud.huawei.com/healthkit/v2/x',
      'https://health-api.cloud.huawei.eu/healthkit/v2/x',
      'https://health-api.cloud.huawei.eu/healthkit/v2/x',
    ]);
  });

  it('never sends the token to a host outside Huawei', async () => {
    request.mockResolvedValue(
      reply(
        403,
        { error: { code: 121001, message: 'cross site' } },
        { location: 'https://evil.test/healthkit/v2/x' }
      )
    );
    await expect(session().post('/x', {})).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refreshes once on 401', async () => {
    request
      .mockResolvedValueOnce(reply(401))
      .mockResolvedValue(reply(200, { ok: true }));
    await session().post('/x', {});
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[1]![0].headers).toMatchObject({
      Authorization: 'Bearer fresh-token',
    });
  });

  it.each([
    [huaweiError(400, 'no default dataCollector found'), 'no_data'],
    [huaweiError(403, 'The query time is out of range.'), 'out_of_range'],
    [huaweiError(403, 'Insufficient Permission'), 'permission'],
    [huaweiError(429, 'too many'), 'rate_limit'],
    [reply(200, {}, { 'x-health-app-privacy': '2' }), 'privacy'],
  ])('sorts Huawei answers into kinds', async (response, kind) => {
    request.mockResolvedValue(response);
    await expect(session().post('/x', {})).rejects.toMatchObject({ kind });
  });

  it('reads the answer of someone who is not a Health app user', async () => {
    request.mockResolvedValue(
      reply(200, { group: [] }, { 'x-health-app-privacy': '3' })
    );
    await expect(session().post('/x', {})).resolves.toEqual({ group: [] });
  });
});

describe('Huawei windows', () => {
  it('cuts long ranges into at most 30 days', () => {
    expect(splitDays('2026-01-01', '2026-03-05')).toEqual([
      { start: '2026-01-01', end: '2026-01-30' },
      { start: '2026-01-31', end: '2026-03-01' },
      { start: '2026-03-02', end: '2026-03-05' },
    ]);
  });

  it('starts a new window where daylight saving changes the offset', () => {
    expect(offsetOfDay('2026-03-07', 'America/New_York')).toBe('-0500');
    expect(offsetOfDay('2026-03-09', 'America/New_York')).toBe('-0400');
    expect(offsetOfDay('2026-03-09', 'Asia/Kolkata')).toBe('+0530');
    expect(
      dailyWindows('2026-03-06', '2026-03-10', 'America/New_York')
    ).toEqual([
      { start: '2026-03-06', end: '2026-03-07', timeZone: '-0500' },
      { start: '2026-03-08', end: '2026-03-10', timeZone: '-0400' },
    ]);
  });

  it('narrows a window that starts before the readable history', async () => {
    request.mockImplementation(async (config) => {
      const body = config.data as { startDay: string };
      return body.startDay < '20260103'
        ? huaweiError(403, 'The query time is out of range.')
        : reply(200, { group: [{ startDay: body.startDay }] });
    });
    const groups = await fetchDailyGroups(
      session(),
      'steps',
      '2026-01-01',
      '2026-01-08',
      'UTC'
    );
    expect(groups.length).toBeGreaterThan(0);
    const read = request.mock.calls
      .map(([config]) => config.data as { startDay: string })
      .filter(({ startDay }) => startDay >= '20260103');
    expect(read.map(({ startDay }) => startDay)).toContain('20260103');
  });

  const window = { start: '2026-01-01', end: '2026-01-07' };

  it('follows the cursor to the last page', async () => {
    request
      .mockResolvedValueOnce(
        reply(200, {
          activityRecord: [{ id: 'a' }],
          hasMoreData: true,
          cursor: 'c1',
        })
      )
      .mockResolvedValueOnce(
        reply(200, { activityRecord: [{ id: 'b' }], hasMoreData: false })
      );
    const result = await fetchActivityWindow(session(), window, 'UTC');
    expect(result.records).toHaveLength(2);
    expect(result.complete).toBe(true);
    expect(request.mock.calls[1]![0].url).toContain('cursor=c1');
  });

  it('leaves a window incomplete when the cursor repeats', async () => {
    request.mockResolvedValue(
      reply(200, { activityRecord: [], hasMoreData: true, cursor: 'same' })
    );
    const result = await fetchActivityWindow(session(), window, 'UTC');
    expect(result.complete).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('reads summaries alone when the detail scopes were not granted', async () => {
    request
      .mockResolvedValueOnce(huaweiError(403, 'Insufficient Permission'))
      .mockResolvedValueOnce(reply(200, { activityRecord: [{ id: 'a' }] }));
    const result = await fetchActivityWindow(session(), window, 'UTC');
    expect(result.records).toHaveLength(1);
    expect(request.mock.calls[0]![0].url).toContain('detailDataType');
    expect(request.mock.calls[1]![0].url).not.toContain('detailDataType');
  });
});
