import { act, renderHook } from '@testing-library/react';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';

describe('useSubmitGuard', () => {
  it('ignores a second save while the first is running', async () => {
    let finish!: () => void;
    const save = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const { result } = renderHook(() => useSubmitGuard());
    let first!: Promise<void>;
    act(() => {
      first = result.current.run(save);
    });
    expect(result.current.isSubmitting).toBe(true);
    await act(() => result.current.run(save));
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await first;
    });
    expect(result.current.isSubmitting).toBe(false);
  });

  it('allows a new save after one fails', async () => {
    const { result } = renderHook(() => useSubmitGuard());
    await act(async () => {
      await expect(
        result.current.run(() => Promise.reject(new Error('nope')))
      ).rejects.toThrow('nope');
    });
    expect(result.current.isSubmitting).toBe(false);
    const save = jest.fn(() => Promise.resolve());
    await act(() => result.current.run(save));
    expect(save).toHaveBeenCalledTimes(1);
  });
});
