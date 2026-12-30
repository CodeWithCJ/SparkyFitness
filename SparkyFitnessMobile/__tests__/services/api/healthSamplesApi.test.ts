import { postHealthMetricSamples } from '../../../src/services/api/healthSamplesApi';
import { apiFetch } from '../../../src/services/api/apiClient';
import { serverReadsPackedSeries } from '../../../src/services/api/healthDataCapabilities';
import {
  unpackHealthMetricSamplesBody,
  type HealthMetricSamplesWriteBody,
} from '@workspace/shared';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn().mockResolvedValue({}),
}));
jest.mock('../../../src/services/api/healthDataCapabilities', () => ({
  serverReadsPackedSeries: jest.fn().mockResolvedValue(false),
}));

describe('postHealthMetricSamples', () => {
  it('keeps the response body out of the app log and forwards the signal', async () => {
    const body: HealthMetricSamplesWriteBody = {
      metric: 'heart_rate',
      source: 'SparkyFitness Mobile',
      mode: 'merge',
      window: {
        start: '2026-11-01T00:00:00.000Z',
        end: '2026-11-02T00:00:00.000Z',
      },
      samples: [{ t: '2026-11-01T08:00:00.000Z', bpm: 66 }],
    };
    const signal = new AbortController().signal;
    const serverConfig = {
      id: 'server-1',
      url: 'https://sparky.example',
      apiKey: 'key-1',
    };
    await postHealthMetricSamples(body, signal, serverConfig);
    expect(apiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/generic-health/samples',
        method: 'POST',
        body,
        signal,
        serverConfig,
        logResponseBody: false,
      })
    );
  });

  it('sends the samples as one text value to a server that reads it (#4789)', async () => {
    jest.mocked(serverReadsPackedSeries).mockResolvedValueOnce(true);
    const body: HealthMetricSamplesWriteBody = {
      metric: 'steps',
      source: 'SparkyFitness Mobile',
      mode: 'merge',
      window: {
        start: '2026-11-01T00:00:00.000Z',
        end: '2026-11-02T00:00:00.000Z',
      },
      samples: [{ t: '2026-11-01T08:00:00.000Z', steps: 90, seconds: 60 }],
    };
    await postHealthMetricSamples(body, undefined, {
      id: 'server-1',
      url: 'https://sparky.example',
      apiKey: 'key-1',
    });
    const sent = jest.mocked(apiFetch).mock.lastCall![0].body;
    expect(sent).toHaveProperty('samples_packed');
    expect(sent).not.toHaveProperty('samples');
    expect(unpackHealthMetricSamplesBody(sent)).toEqual(body);
  });
});
