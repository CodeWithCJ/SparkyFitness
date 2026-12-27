import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useExerciseEquipmentLinkChoice,
  useLoadExerciseEquipmentLinks,
} from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import { OPTIONAL_READ_WAIT_MS } from '@/utils/withDeadline';
import {
  clearExerciseEquipmentLink,
  fetchExerciseEquipmentLinks,
  setExerciseEquipmentLink,
} from '@/api/ExerciseEquipmentLinks/exerciseEquipmentLinkService';

jest.mock('@/api/ExerciseEquipmentLinks/exerciseEquipmentLinkService', () => ({
  fetchExerciseEquipmentLinks: jest.fn(),
  setExerciseEquipmentLink: jest.fn(),
  clearExerciseEquipmentLink: jest.fn(),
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

describe('useExerciseEquipmentLinkChoice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    (fetchExerciseEquipmentLinks as jest.Mock).mockResolvedValue({
      links: [{ exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null }],
    });
  });

  it('follows the saved link and writes nothing when it is not changed', async () => {
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    await waitFor(() => expect(result.current.choice).toBe('bar:ssb'));
    await act(() => result.current.save('e1'));
    expect(setExerciseEquipmentLink).not.toHaveBeenCalled();
    expect(clearExerciseEquipmentLink).not.toHaveBeenCalled();
  });

  it('saves a new pick, and clears the link for Automatic', async () => {
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    await waitFor(() => expect(result.current.choice).toBe('bar:ssb'));
    act(() => result.current.setChoice('machine:m1'));
    await act(() => result.current.save('e1'));
    expect(setExerciseEquipmentLink).toHaveBeenCalledWith('e1', {
      gym_machine_id: 'm1',
    });
    act(() => result.current.setChoice('automatic'));
    await act(() => result.current.save('e1'));
    expect(clearExerciseEquipmentLink).toHaveBeenCalledWith('e1');
  });

  it('says whether the link was saved', async () => {
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    await waitFor(() => expect(result.current.choice).toBe('bar:ssb'));
    // Nothing to save counts as saved.
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.save('e1');
    });
    expect(saved).toBe(true);
    (setExerciseEquipmentLink as jest.Mock).mockRejectedValueOnce(
      new Error('offline')
    );
    act(() => result.current.setChoice('machine:m1'));
    await act(async () => {
      saved = await result.current.save('e1');
    });
    expect(saved).toBe(false);
  });

  it('saves Automatic picked before the links load', async () => {
    (fetchExerciseEquipmentLinks as jest.Mock).mockReturnValue(
      new Promise(() => {})
    );
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    act(() => result.current.setChoice('automatic'));
    await act(() => result.current.save('e1'));
    expect(clearExerciseEquipmentLink).toHaveBeenCalledWith('e1');
  });

  it('copies the choice to a duplicate', async () => {
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    await waitFor(() => expect(result.current.choice).toBe('bar:ssb'));
    await act(() => result.current.copyTo('copy-1'));
    expect(setExerciseEquipmentLink).toHaveBeenCalledWith('copy-1', {
      bar_id: 'ssb',
    });
  });

  it("copies the original's link even when the copy is saved before the links load", async () => {
    let resolveLinks!: (value: unknown) => void;
    (fetchExerciseEquipmentLinks as jest.Mock).mockReturnValue(
      new Promise((resolve) => {
        resolveLinks = resolve;
      })
    );
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    expect(result.current.choice).toBe('automatic');
    const copying = result.current.copyTo('copy-1');
    resolveLinks({
      links: [{ exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null }],
    });
    await act(() => copying);
    expect(setExerciseEquipmentLink).toHaveBeenCalledWith('copy-1', {
      bar_id: 'ssb',
    });
  });

  it('copies nothing for an original with no link', async () => {
    (fetchExerciseEquipmentLinks as jest.Mock).mockResolvedValue({
      links: [],
    });
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    await act(() => result.current.copyTo('copy-1'));
    expect(setExerciseEquipmentLink).not.toHaveBeenCalled();
    expect(clearExerciseEquipmentLink).not.toHaveBeenCalled();
  });

  it('reads no links while acting for someone', () => {
    mockActingOnBehalf = true;
    const { result } = renderHook(() => useExerciseEquipmentLinkChoice(), {
      wrapper,
    });
    act(() => result.current.edit('e1'));
    expect(result.current.choice).toBe('automatic');
    expect(fetchExerciseEquipmentLinks).not.toHaveBeenCalled();
  });
});

describe('useLoadExerciseEquipmentLinks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
  });
  afterEach(() => jest.useRealTimers());

  it('returns the links that arrive in time', async () => {
    (fetchExerciseEquipmentLinks as jest.Mock).mockResolvedValue({
      links: [{ exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null }],
    });
    const { result } = renderHook(() => useLoadExerciseEquipmentLinks(), {
      wrapper,
    });
    await expect(result.current()).resolves.toEqual([
      { exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null },
    ]);
  });

  it('gives up on links that do not arrive in time', async () => {
    jest.useFakeTimers();
    (fetchExerciseEquipmentLinks as jest.Mock).mockReturnValue(
      new Promise(() => {})
    );
    const { result } = renderHook(() => useLoadExerciseEquipmentLinks(), {
      wrapper,
    });
    const loaded = result.current();
    await act(async () => {
      jest.advanceTimersByTime(OPTIONAL_READ_WAIT_MS);
    });
    await expect(loaded).resolves.toEqual([]);
  });
});
