import { QueryClient } from '@tanstack/react-query';
import { createMutationCache } from '@/lib/mutationCache';

const toast = jest.fn();
jest.mock('@/hooks/use-toast', () => ({
  toast: (props: unknown) => toast(props),
}));
jest.mock('@/utils/logging', () => ({ error: jest.fn() }));
jest.mock('@/utils/userPreferences', () => ({
  getUserLoggingLevel: () => 'ERROR',
}));

async function failWith(errorMessage: (err: unknown) => string) {
  const client = new QueryClient({ mutationCache: createMutationCache() });
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => Promise.reject(new Error('Meal is used in a meal plan')),
    meta: { errorMessage },
  });
  await mutation.execute(undefined).catch(() => undefined);
}

describe('mutation error toast', () => {
  beforeEach(() => toast.mockClear());

  it('adds the error detail after a message that does not name it', async () => {
    await failWith(() => 'Failed to delete meal.');

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Failed to delete meal. — Meal is used in a meal plan',
      })
    );
  });

  it('shows a message that already names the detail once', async () => {
    await failWith((err) => `Failed to delete meal: ${(err as Error).message}`);

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Failed to delete meal: Meal is used in a meal plan',
      })
    );
  });
});
