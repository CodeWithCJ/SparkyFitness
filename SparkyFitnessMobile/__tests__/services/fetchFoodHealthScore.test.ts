import type { FoodHealthScore } from '@workspace/shared';
import { apiFetch } from '../../src/services/api/apiClient';
import { fetchFoodHealthScore } from '../../src/services/api/foodsApi';

const savedScore: FoodHealthScore = {
  nutri_score: { grade: 'a', score: null, source: 'provider' },
  warnings: { brazil: [], chile: [], mexico: [] },
};
const serverScore: FoodHealthScore = {
  nutri_score: { grade: 'c', score: 5, source: 'computed' },
  warnings: { brazil: [], chile: [], mexico: [] },
};

jest.mock('../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

// The phone's saved copy is the food from before the save.
jest.mock('../../src/offline/withOfflineFallback', () => ({
  withOfflineFallback: () =>
    Promise.resolve({ id: 'food-1', health_score: savedScore }),
}));

describe('fetchFoodHealthScore', () => {
  it('returns the score the server holds now', async () => {
    jest
      .mocked(apiFetch)
      .mockResolvedValue({ id: 'food-1', health_score: serverScore });

    await expect(fetchFoodHealthScore('food-1')).resolves.toEqual(serverScore);
  });

  it('never answers from the saved copy when the server cannot be read', async () => {
    jest
      .mocked(apiFetch)
      .mockRejectedValue(new TypeError('Network request failed'));

    await expect(fetchFoodHealthScore('food-1')).resolves.toBeUndefined();
  });

  it('gives up on an answer whose body stalls after the headers', async () => {
    const READ_TIMEOUT_MS = 10_000;
    jest.useFakeTimers();
    jest.mocked(apiFetch).mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    const result = fetchFoodHealthScore('food-1');
    jest.advanceTimersByTime(READ_TIMEOUT_MS);

    await expect(result).resolves.toBeUndefined();
    jest.useRealTimers();
  });
});
