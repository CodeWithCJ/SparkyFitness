import { act, renderHook } from '@testing-library/react';
import { useCopyTime } from '@/hooks/Diary/useCopyTime';

it('remembers the copy switch across visits and isolates diaries', () => {
  const first = renderHook(() => useCopyTime('one'));
  expect(first.result.current.enabled).toBe(false);
  act(() => first.result.current.change(true));
  first.unmount();

  const next = renderHook((id: string) => useCopyTime(id), {
    initialProps: 'one',
  });
  expect(next.result.current.enabled).toBe(true);
  next.rerender('two');
  expect(next.result.current.enabled).toBe(false);
  next.rerender('one');
  expect(next.result.current.enabled).toBe(true);
  localStorage.removeItem('diary.copyAtCurrentTime.one');
});
