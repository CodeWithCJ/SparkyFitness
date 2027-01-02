import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useLoadPlateInventory,
  usePlateInventory,
  useResetPlateInventoryMutation,
  useSavePlateInventoryMutation,
} from '@/hooks/PlateInventory/usePlateInventory';
import { plateInventoryKeys } from '@/api/keys/plateInventory';
import { HttpApiError } from '@/api/api';
import { OPTIONAL_READ_WAIT_MS } from '@/utils/withDeadline';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '@/api/PlateInventory/plateInventoryService';

jest.mock('@/api/PlateInventory/plateInventoryService', () => ({
  fetchPlateInventory: jest.fn(),
  savePlateInventory: jest.fn(),
  deletePlateInventory: jest.fn(),
}));

const mockInvalidateLinks = jest.fn();
jest.mock('@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks', () => ({
  useInvalidateExerciseEquipmentLinks: () => mockInvalidateLinks,
}));

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe('usePlateInventory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
  });

  it('loads the inventory for the signed-in person', async () => {
    (fetchPlateInventory as jest.Mock).mockResolvedValue({ inventory: null });
    const { result } = renderHook(() => usePlateInventory(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchPlateInventory).toHaveBeenCalledTimes(1);
  });

  it('does not request it while acting on behalf of someone', () => {
    mockActingOnBehalf = true;
    const { result } = renderHook(() => usePlateInventory(), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetchPlateInventory).not.toHaveBeenCalled();
  });
});

describe('useSavePlateInventoryMutation', () => {
  beforeEach(() => jest.clearAllMocks());

  it('refreshes the exercise links, which a removed bar loses', async () => {
    (savePlateInventory as jest.Mock).mockResolvedValue({});
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper,
    });
    await act(() =>
      result.current.mutateAsync({
        weight_unit: 'kg',
        bars: [{ id: 'b', name: null, kind: 'barbell', weight: 20 }],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
      })
    );
    expect(mockInvalidateLinks).toHaveBeenCalledTimes(1);
  });

  it('caches the saved inventory, so a reopened form starts from its updated_at', async () => {
    const saved = {
      weight_unit: 'kg',
      bars: [{ id: 'b', name: null, kind: 'barbell', weight: 20 }],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      updated_at: '2026-12-28T10:00:00.000Z',
    };
    (savePlateInventory as jest.Mock).mockResolvedValue(saved);
    // The refresh never lands, as when the form is reopened at once.
    (fetchPlateInventory as jest.Mock).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    client.setQueryData(plateInventoryKeys.all, {
      inventory: { ...saved, updated_at: '2026-12-01T10:00:00.000Z' },
    });
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(() =>
      result.current.mutateAsync({
        weight_unit: 'kg',
        bars: saved.bars,
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
        expected_updated_at: '2026-12-01T10:00:00.000Z',
      } as never)
    );
    expect(client.getQueryData(plateInventoryKeys.all)).toEqual({
      inventory: saved,
    });
  });

  const accountSaved = {
    weight_unit: 'kg',
    bars: [{ id: 'b', name: null, kind: 'barbell', weight: 20 }],
    plates: [],
    collars_enabled: false,
    collar_weight: 0,
    updated_at: '2026-12-28T10:00:00.000Z',
  };

  // Saves with the answer held; `takeOver` lets another account take over (as
  // useAuth does: the cache is cleared and refilled) before it answers. Returns
  // what the cache holds afterwards.
  const saveWithHeldAnswer = async (
    cachedBefore: unknown,
    takeOver: ((client: QueryClient) => void) | null
  ) => {
    let answer!: (value: unknown) => void;
    (savePlateInventory as jest.Mock).mockReturnValue(
      new Promise((resolve) => (answer = resolve))
    );
    (fetchPlateInventory as jest.Mock).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    if (cachedBefore !== undefined) {
      client.setQueryData(plateInventoryKeys.all, cachedBefore);
    }
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    let saving!: Promise<unknown>;
    act(() => {
      saving = result.current.mutateAsync(accountSaved as never);
    });
    takeOver?.(client);
    await act(async () => {
      answer(accountSaved);
      await saving;
    });
    return client.getQueryData(plateInventoryKeys.all);
  };

  const next = { inventory: { ...accountSaved, bars: [] } };
  const anotherAccount = (client: QueryClient) => {
    client.clear();
    client.setQueryData(plateInventoryKeys.all, next);
  };

  it('leaves the next account alone when a save answers after an account change', async () => {
    expect(
      await saveWithHeldAnswer({ inventory: accountSaved }, anotherAccount)
    ).toEqual(next);
    expect(mockInvalidateLinks).not.toHaveBeenCalled();
  });

  it('leaves the next account alone also when neither account read the inventory', async () => {
    // The next account has not read its inventory yet either, so nothing in
    // the cache would show the switch.
    const cached = await saveWithHeldAnswer(undefined, (client) =>
      client.clear()
    );
    expect(cached).toBeUndefined();
    expect(mockInvalidateLinks).not.toHaveBeenCalled();
  });

  it('caches what was saved when the inventory was never read', async () => {
    expect(await saveWithHeldAnswer(undefined, null)).toEqual({
      inventory: accountSaved,
    });
    expect(mockInvalidateLinks).toHaveBeenCalledTimes(1);
  });

  it('does not let a read from before the save replace what was saved', async () => {
    const saved = {
      weight_unit: 'kg',
      bars: [],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
      updated_at: '2026-12-28T10:00:00.000Z',
    };
    const old = {
      inventory: { ...saved, updated_at: '2026-12-01T10:00:00.000Z' },
    };
    (savePlateInventory as jest.Mock).mockResolvedValue(saved);
    const client = new QueryClient();
    client.setQueryData(plateInventoryKeys.all, old);
    let answerRead!: (value: unknown) => void;
    // A read on its way when the save is made, with no form watching.
    const reading = client
      .fetchQuery({
        queryKey: plateInventoryKeys.all,
        queryFn: () => new Promise((resolve) => (answerRead = resolve)),
      })
      .catch(() => undefined);
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(() => result.current.mutateAsync(saved as never));
    await act(async () => {
      answerRead(old);
      await reading;
    });
    expect(client.getQueryData(plateInventoryKeys.all)).toEqual({
      inventory: saved,
    });
  });

  it('reads the inventory again when a save is refused as changed elsewhere', async () => {
    (savePlateInventory as jest.Mock).mockRejectedValue(
      new HttpApiError('changed', 409, 'PLATE_INVENTORY_CHANGED')
    );
    const client = new QueryClient();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(async () => {
      await result.current
        .mutateAsync({
          weight_unit: 'kg',
          bars: [{ id: 'b', name: null, kind: 'barbell', weight: 20 }],
          plates: [],
          collars_enabled: false,
          collar_weight: 0,
          expected_updated_at: '2026-12-01T10:00:00.000Z',
        })
        .catch(() => undefined);
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: plateInventoryKeys.all,
    });
    expect(mockInvalidateLinks).not.toHaveBeenCalled();
  });
});

describe('useResetPlateInventoryMutation', () => {
  beforeEach(() => jest.clearAllMocks());

  it('caches no inventory, so a reopened form does not send the deleted one', async () => {
    (deletePlateInventory as jest.Mock).mockResolvedValue({ success: true });
    (fetchPlateInventory as jest.Mock).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    client.setQueryData(plateInventoryKeys.all, {
      inventory: {
        weight_unit: 'kg',
        bars: [],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
        updated_at: '2026-12-01T10:00:00.000Z',
      },
    });
    const { result } = renderHook(() => useResetPlateInventoryMutation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(() => result.current.mutateAsync());
    expect(client.getQueryData(plateInventoryKeys.all)).toEqual({
      inventory: null,
    });
    expect(mockInvalidateLinks).toHaveBeenCalledTimes(1);
  });
});

describe('useLoadPlateInventory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
  });
  afterEach(() => jest.useRealTimers());

  const inventoryWithBar = (id: string) => ({
    weight_unit: 'kg',
    bars: [{ id, name: null, kind: 'barbell', weight: 20 }],
    plates: [],
    collars_enabled: false,
    collar_weight: 0,
  });

  it('reads again once the cached inventory is marked stale', async () => {
    const client = new QueryClient();
    client.setQueryData(plateInventoryKeys.all, {
      inventory: inventoryWithBar('old'),
    });
    await client.invalidateQueries({ queryKey: plateInventoryKeys.all });
    (fetchPlateInventory as jest.Mock).mockResolvedValue({
      inventory: inventoryWithBar('new'),
    });
    const { result } = renderHook(() => useLoadPlateInventory(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const inventory = await result.current();
    expect(fetchPlateInventory).toHaveBeenCalledTimes(1);
    expect(inventory?.bars[0]?.id).toBe('new');
  });

  it('gives up on an inventory that does not arrive in time', async () => {
    jest.useFakeTimers();
    (fetchPlateInventory as jest.Mock).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useLoadPlateInventory(), { wrapper });
    const loaded = result.current();
    await act(async () => {
      jest.advanceTimersByTime(OPTIONAL_READ_WAIT_MS);
    });
    await expect(loaded).resolves.toBeNull();
  });
});
