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

it('keeps date copies independent of the remembered shortcut', () => {
  const shortcut = renderHook(() => useCopyTime('separate'));
  act(() => shortcut.result.current.change(true, true));
  const date = renderHook(() => useCopyTime('separate', 'date'));
  expect(date.result.current.enabled).toBe(false);
  expect(date.result.current.skipPrompt).toBe(false);
  act(() => date.result.current.change(true));
  const reopened = renderHook(() => useCopyTime('separate'));
  expect(reopened.result.current.skipPrompt).toBe(true);
  localStorage.removeItem('diary.copyAtCurrentTime.separate');
  localStorage.removeItem('diary.copyToDateAtCurrentTime.separate');
});
