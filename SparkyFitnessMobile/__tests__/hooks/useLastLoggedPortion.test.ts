import { renderHook, waitFor } from '@testing-library/react-native';
import { useLastLoggedPortion } from '../../src/hooks/useLastLoggedPortion';
import { fetchLastLoggedPortion } from '../../src/services/api/foodEntriesApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/foodEntriesApi', () => ({
  fetchLastLoggedPortion: jest.fn(),
}));

const mockFetch = jest.mocked(fetchLastLoggedPortion);
const FOOD = '123e4567-e89b-12d3-a456-426614174000';

const render = (foodId: string | undefined, enabled: boolean) =>
  renderHook(() => useLastLoggedPortion(foodId, enabled), {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });

describe('useLastLoggedPortion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockResolvedValue({ quantity: 2, unit: 'cup', variant_id: 'v1' });
  });

  it('reads what was last logged for a saved food', async () => {
    const { result } = render(FOOD, true);
    await waitFor(() =>
      expect(result.current.data).toEqual({
        quantity: 2,
        unit: 'cup',
        variant_id: 'v1',
      })
    );
    expect(mockFetch).toHaveBeenCalledWith(FOOD);
  });

  it('reads nothing while it is switched off', () => {
    render(FOOD, false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reads nothing without a food', () => {
    render(undefined, true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reads nothing for a food still waiting on the phone', () => {
    render('pendingfood-abc', true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('does not retry a failed read, so the normal start stands', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    const { result } = render(FOOD, true);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
