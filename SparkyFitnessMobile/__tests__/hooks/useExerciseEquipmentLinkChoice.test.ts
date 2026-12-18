import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useExerciseEquipmentLinkChoice } from '../../src/hooks/useExerciseEquipmentLinks';
import {
  clearExerciseEquipmentLink,
  fetchExerciseEquipmentLinks,
  setExerciseEquipmentLink,
} from '../../src/services/api/exerciseEquipmentLinkApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/exerciseEquipmentLinkApi', () => ({
  fetchExerciseEquipmentLinks: jest.fn(),
  setExerciseEquipmentLink: jest.fn(async () => ({})),
  clearExerciseEquipmentLink: jest.fn(async () => true),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useExerciseMutations', () => ({
  invalidateEquipmentLinkCaches: jest.fn(),
}));

const renderChoice = (exerciseId: string | null) =>
  renderHook(() => useExerciseEquipmentLinkChoice(exerciseId), {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });

describe('useExerciseEquipmentLinkChoice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("copies the original's link even when the copy is saved before the links load", async () => {
    let resolveLinks!: (value: unknown) => void;
    jest.mocked(fetchExerciseEquipmentLinks).mockReturnValue(
      new Promise((resolve) => {
        resolveLinks = resolve;
      }) as never
    );
    const { result } = renderChoice('e1');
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

  it('copies nothing for a new exercise or an original with no link', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockResolvedValue({ links: [] } as never);
    const fresh = renderChoice(null);
    await act(() => fresh.result.current.copyTo('new-1'));
    const copy = renderChoice('e1');
    await act(() => copy.result.current.copyTo('copy-1'));
    expect(setExerciseEquipmentLink).not.toHaveBeenCalled();
    expect(clearExerciseEquipmentLink).not.toHaveBeenCalled();
  });

  it('copies the pick the person made over the original link', async () => {
    jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValue({
      links: [{ exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null }],
    } as never);
    const { result } = renderChoice('e1');
    act(() => result.current.setChoice('machine:m1'));
    await act(() => result.current.copyTo('copy-1'));
    expect(setExerciseEquipmentLink).toHaveBeenCalledWith('copy-1', {
      gym_machine_id: 'm1',
    });
    expect(fetchExerciseEquipmentLinks).toHaveBeenCalledTimes(1);
  });

  it('saves Automatic picked before the links load', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockReturnValue(new Promise(() => {}) as never);
    const { result } = renderChoice('e1');
    act(() => result.current.setChoice('automatic'));
    await act(() => result.current.save('e1'));
    expect(clearExerciseEquipmentLink).toHaveBeenCalledWith('e1');
  });

  it('skips an unchanged choice once the links have loaded', async () => {
    jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValue({
      links: [{ exercise_id: 'e1', bar_id: 'ssb', gym_machine_id: null }],
    } as never);
    const { result } = renderChoice('e1');
    await waitFor(() => expect(result.current.choice).toBe('bar:ssb'));
    act(() => result.current.setChoice('bar:ssb'));
    await act(() => result.current.save('e1'));
    expect(setExerciseEquipmentLink).not.toHaveBeenCalled();
    expect(clearExerciseEquipmentLink).not.toHaveBeenCalled();
  });
});
