import { act, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FoodSourceSyncJob } from '@workspace/shared';
import BulkFoodSyncDialog from '@/components/BulkFoodSyncDialog';
import { foodSourceSyncKeys } from '@/hooks/Foods/useFoodSourceSync';
import { foodKeys } from '@/api/keys/meals';
import {
  getActiveFoodSourceSync,
  getFoodSourceSyncJob,
} from '@/api/Foods/foodSourceSyncService';
import en from '../../../public/locales/en/translation.json';

jest.mock('@/api/Foods/foodSourceSyncService', () => ({
  getActiveFoodSourceSync: jest.fn(),
  getFoodSourceSyncJob: jest.fn(),
  startFoodSourceSync: jest.fn(),
  cancelFoodSourceSync: jest.fn(),
  syncFoodFromSource: jest.fn(),
}));

const job = (status: FoodSourceSyncJob['status']): FoodSourceSyncJob => ({
  id: '11111111-1111-4111-8111-111111111111',
  status,
  cancel_requested: false,
  options: { update_diary_entries: false, sync_diary_photos: false },
  total_items: 1,
  processed_items: status === 'running' ? 0 : 1,
  updated_items: status === 'running' ? 0 : 1,
  unchanged_items: 0,
  skipped_items: 0,
  failed_items: 0,
  error: null,
  created_at: '2026-12-22T00:00:00.000Z',
  started_at: '2026-12-22T00:00:00.000Z',
  finished_at: status === 'running' ? null : '2026-12-22T00:00:05.000Z',
  items: [],
});

describe('BulkFoodSyncDialog', () => {
  beforeAll(async () => {
    await i18n.use(initReactI18next).init({
      lng: 'en',
      fallbackLng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  });

  it('keeps a job found through /active until its terminal poll, then invalidates', async () => {
    // /active reports the running job once, then nothing (the job finished
    // between that read and the next poll of the job itself).
    jest
      .mocked(getActiveFoodSourceSync)
      .mockResolvedValueOnce({ job: job('running') })
      .mockResolvedValue({ job: null });
    jest
      .mocked(getFoodSourceSyncJob)
      .mockResolvedValueOnce({ job: job('running') })
      .mockResolvedValue({ job: job('done') });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidate = jest.spyOn(client, 'invalidateQueries');

    render(
      <QueryClientProvider client={client}>
        <BulkFoodSyncDialog
          isOpen={false}
          onOpenChange={jest.fn()}
          foods={[]}
        />
      </QueryClientProvider>
    );

    // The job is tracked and still running; now /active answers null before
    // the job's own poll has seen it finish.
    await waitFor(() => expect(getFoodSourceSyncJob).toHaveBeenCalledTimes(1));
    await act(async () => {
      await client.refetchQueries({ queryKey: foodSourceSyncKeys.active() });
    });
    expect(client.getQueryData(foodSourceSyncKeys.active())).toEqual({
      job: null,
    });
    // No cache of any kind is invalidated before the job is seen finishing.
    expect(invalidate).not.toHaveBeenCalled();

    await waitFor(
      () => expect(invalidate).toHaveBeenCalledWith({ queryKey: foodKeys.all }),
      { timeout: 5000 }
    );
    expect(getFoodSourceSyncJob).toHaveBeenCalledWith(job('done').id);
  });
});
