import { vi, beforeEach, afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import axios from 'axios';
import { weatherConditionsResponseSchema } from '@workspace/shared';
import errorHandler from '../middleware/errorHandler.js';
import weatherRoutes from '../routes/v2/weatherRoutes.js';
import { resolveWeatherProvider } from '../services/weatherConfig.js';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../services/weatherConfig', () => ({
  resolveWeatherProvider: vi.fn(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    Object.assign(req, { user: { email: req.header('x-test-email') } });
    next();
  },
}));
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const mockedGet = vi.mocked(axios.get);
const resolveProvider = vi.mocked(resolveWeatherProvider);

const app = express();
app.use(express.json());
app.use('/api/v2/weather', weatherRoutes);
app.use(errorHandler);

const delegateApp = express();
delegateApp.use((req, _res, next) => {
  req.originalUserId = 'delegate-user-id';
  next();
});
delegateApp.use('/api/v2/weather', weatherRoutes);
delegateApp.use(errorHandler);

const NOW = new Date('2026-07-15T14:20:00Z');
const hours = Array.from({ length: 48 }, (_, i) => {
  const at = new Date(Date.UTC(2026, 6, 15, i));
  return at.toISOString().slice(0, 13) + ':00';
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resolveProvider.mockResolvedValue({ url: 'https://api.open-meteo.com' });
  mockedGet.mockResolvedValue({
    data: {
      hourly: {
        time: hours,
        temperature_2m: hours.map((_, i) => 20 + (i % 24) / 2),
        relative_humidity_2m: hours.map(() => 60),
        dew_point_2m: hours.map(() => 18),
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/v2/weather/conditions', () => {
  it('does not look the weather up for the demo account', async () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');
    vi.stubEnv('SPARKY_FITNESS_DEMO_EMAIL', 'demo@example.com');
    try {
      const res = await request(app)
        .get('/api/v2/weather/conditions?lat=48.13715&lon=11.57549')
        .set('x-test-email', 'demo@example.com');
      expect(res.status).toBe(403);
      expect(resolveProvider).not.toHaveBeenCalled();
      expect(mockedGet).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('returns the current hour and the next 12', async () => {
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=48.13715&lon=11.57549'
    );
    expect(res.status).toBe(200);
    const body = weatherConditionsResponseSchema.parse(res.body);
    expect(body.configured).toBe(true);
    if (!body.configured) return;
    expect(body.hours).toHaveLength(13);
    expect(body.hours[0]).toEqual({
      time: '2026-07-15T14:00:00.000Z',
      temperatureCelsius: 27,
      dewPointCelsius: 18,
      humidityPercent: 60,
    });
    expect(body.hours[12].time).toBe('2026-07-16T02:00:00.000Z');
  });

  it('adds wind, rain and weather code only when hours are asked for', async () => {
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=10&lon=10&hours=36'
    );
    const body = weatherConditionsResponseSchema.parse(res.body);
    if (!body.configured) throw new Error('expected a provider');
    expect(body.hours).toHaveLength(34);
    // This provider left the three out: each is null, not missing.
    expect(body.hours[0]).toMatchObject({
      windSpeedMps: null,
      precipitationProbability: null,
      weatherCode: null,
    });
    expect(mockedGet.mock.calls[0][1]?.params).toMatchObject({
      hourly:
        'temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,precipitation_probability,weather_code',
      wind_speed_unit: 'ms',
      end_date: '2026-07-17',
    });
  });

  it('refuses more than 36 hours', async () => {
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=10&lon=10&hours=37'
    );
    expect(res.status).toBe(400);
  });

  it('rounds the place to two decimals and asks the forecast for dew point', async () => {
    await request(app).get(
      '/api/v2/weather/conditions?lat=48.13715&lon=11.57549'
    );
    const [url, config] = mockedGet.mock.calls[0];
    expect(url).toBe('https://api.open-meteo.com/v1/forecast');
    expect(config?.params).toMatchObject({
      latitude: '48.14',
      longitude: '11.58',
      hourly: 'temperature_2m,relative_humidity_2m,dew_point_2m',
      start_date: '2026-07-15',
      end_date: '2026-07-16',
    });
    expect(config?.maxRedirects).toBe(0);
  });

  it('works the dew point out from humidity when the provider gives none', async () => {
    mockedGet.mockResolvedValue({
      data: {
        hourly: {
          time: hours,
          temperature_2m: hours.map(() => 30),
          relative_humidity_2m: hours.map(() => 50),
        },
      },
    });
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=10&lon=10'
    );
    expect(res.body.hours[0].dewPointCelsius).toBeCloseTo(18.4, 1);
  });

  it('says not configured and asks nothing without a weather provider', async () => {
    resolveProvider.mockResolvedValue(null);
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=10&lon=10'
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ configured: false });
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it('answers empty hours when the provider fails', async () => {
    mockedGet.mockRejectedValue(new Error('boom'));
    const res = await request(app).get(
      '/api/v2/weather/conditions?lat=10&lon=10'
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ configured: true, hours: [] });
  });

  it('refuses missing, impossible or 0,0 coordinates', async () => {
    for (const query of [
      '',
      '?lat=91&lon=0',
      '?lat=abc&lon=1',
      '?lat=0&lon=0',
    ]) {
      const res = await request(app).get(`/api/v2/weather/conditions${query}`);
      expect(res.status).toBe(400);
    }
    expect(resolveProvider).not.toHaveBeenCalled();
  });

  it('refuses someone acting for the owner', async () => {
    const res = await request(delegateApp).get(
      '/api/v2/weather/conditions?lat=10&lon=10'
    );
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/weather conditions/);
    expect(resolveProvider).not.toHaveBeenCalled();
  });
});
