import {
  fetchCustomReportData,
  parseCustomReports,
} from '../../src/services/api/customReportsApi';
import { apiFetch } from '../../src/services/api/apiClient';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));

const api = jest.mocked(apiFetch);

beforeEach(() => jest.resetAllMocks());

const report = (id: string, name: string) => ({
  id,
  name,
  config: {
    version: 1,
    bucket: 'week',
    series: [
      {
        id: 'steps',
        label: 'Steps',
        source: { kind: 'metric', metric: 'steps' },
        axis: 'left',
        chart: 'bar',
        color: 0,
        smoothing: 'none',
      },
    ],
  },
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
});

describe('parseCustomReports', () => {
  it('keeps the reports that read and skips one that does not', () => {
    const reports = parseCustomReports({
      reports: [
        report('11111111-1111-4111-8111-111111111111', 'Good'),
        { id: 'nope', name: 'Broken' },
      ],
    });
    expect(reports.map((item) => item.name)).toEqual(['Good']);
  });

  it('reads anything that is not a list as no reports', () => {
    expect(parseCustomReports(null)).toEqual([]);
    expect(parseCustomReports({ reports: 'x' })).toEqual([]);
  });
});

describe('fetchCustomReportData', () => {
  it('asks for the metrics over the window and validates the answer', async () => {
    api.mockResolvedValue({ metrics: { steps: { '2026-12-01': 8000 } } });
    const result = await fetchCustomReportData(
      ['steps', 'mood'],
      '2026-12-01',
      '2026-12-07'
    );
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint:
          '/api/v2/custom-reports/data?metrics=steps%2Cmood&startDate=2026-12-01&endDate=2026-12-07',
      })
    );
    expect(result.metrics.steps?.['2026-12-01']).toBe(8000);
  });

  it('refuses an answer that is not the contract', async () => {
    api.mockResolvedValue({ metrics: { notAMetric: {} } });
    await expect(
      fetchCustomReportData(['steps'], '2026-12-01', '2026-12-07')
    ).rejects.toThrow();
  });
});
