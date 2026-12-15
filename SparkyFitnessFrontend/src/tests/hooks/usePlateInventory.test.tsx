import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useBarEquipmentTags,
  usePlateInventory,
  useSavePlateInventoryMutation,
} from '@/hooks/PlateInventory/usePlateInventory';
import {
  fetchPlateInventory,
  savePlateInventory,
} from '@/api/PlateInventory/plateInventoryService';
import { toast } from '@/hooks/use-toast';

jest.mock('@/api/PlateInventory/plateInventoryService', () => ({
  fetchPlateInventory: jest.fn(),
  savePlateInventory: jest.fn(),
  deletePlateInventory: jest.fn(),
}));

const mockInvalidateExercises = jest.fn();
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useExerciseInvalidation: () => mockInvalidateExercises,
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));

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

const savedBody = {
  weight_unit: 'kg' as const,
  bars: [{ id: 'b', name: null, kind: 'barbell' as const, weight: 20 }],
  plates: [],
  collars_enabled: false,
  collar_weight: 0,
};

describe('useSavePlateInventoryMutation', () => {
  beforeEach(() => jest.clearAllMocks());

  it('refreshes exercises and says how many when a rename reached them', async () => {
    (savePlateInventory as jest.Mock).mockResolvedValue({
      exercises_renamed: 3,
    });
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper,
    });
    await act(() => result.current.mutateAsync(savedBody));
    expect(mockInvalidateExercises).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({
      description: 'Updated the bar name in 3 exercises.',
    });
  });

  it('refreshes exercises without a toast when nothing was renamed', async () => {
    (savePlateInventory as jest.Mock).mockResolvedValue({
      exercises_renamed: 0,
    });
    const { result } = renderHook(() => useSavePlateInventoryMutation(), {
      wrapper,
    });
    await act(() => result.current.mutateAsync(savedBody));
    // Bar names count as equipment in alternatives and filters, so those
    // refresh on every save; only a rename is announced.
    expect(mockInvalidateExercises).toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('useBarEquipmentTags', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
  });

  it("offers the person's named bars without adding any other tag", async () => {
    (fetchPlateInventory as jest.Mock).mockResolvedValue({
      inventory: {
        ...savedBody,
        bars: [
          ...savedBody.bars,
          { id: 's', name: 'Safety squat bar', kind: 'other', weight: 30 },
        ],
      },
    });
    const { result } = renderHook(() => useBarEquipmentTags(), { wrapper });
    await waitFor(() =>
      expect(result.current.suggestions[0]).toBe('Safety squat bar')
    );
    expect(result.current.suggestions).toContain('barbell');
    expect(result.current.resolveValue('safety squat bar')).toBe(
      'Safety squat bar'
    );
    expect(result.current.resolveValue('Dumbbells')).toBe('dumbbell');
    expect('withBarKind' in result.current).toBe(false);
  });
});
