import { apiFetch } from '../../../src/services/api/apiClient';
import { ApiError } from '../../../src/services/api/errors';
import { fetchWeatherConditions } from '../../../src/services/api/weatherApi';

jest.mock('../../../src/services/api/apiClient');

const mockedApiFetch = jest.mocked(apiFetch);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('fetchWeatherConditions', () => {
  it('asks for the place rounded to two decimals', async () => {
    mockedApiFetch.mockResolvedValueOnce({
      configured: true,
      hours: [
        {
          time: '2026-07-15T14:00:00.000Z',
          temperatureCelsius: 29,
          dewPointCelsius: 21,
          humidityPercent: 62,
        },
      ],
    } as never);
    const result = await fetchWeatherConditions(48.13715, 11.57549);
    expect(mockedApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/v2/weather/conditions?lat=48.14&lon=11.58',
      })
    );
    expect(result).toMatchObject({ configured: true });
  });

  it('reads a server without the route as no provider', async () => {
    mockedApiFetch.mockRejectedValueOnce(new ApiError('Not found', 404));
    await expect(fetchWeatherConditions(1, 2)).resolves.toEqual({
      configured: false,
    });
  });

  it('passes other errors on', async () => {
    mockedApiFetch.mockRejectedValueOnce(new ApiError('Boom', 500));
    await expect(fetchWeatherConditions(1, 2)).rejects.toThrow('Boom');
  });
});
