import { act, renderHook } from '@testing-library/react';
import { useFieldDrafts } from '@/hooks/CheckIn/useFieldDrafts';

const render = (stored: Record<string, string>) =>
  renderHook(({ values }) => useFieldDrafts(values, '2025-05-02', true), {
    initialProps: { values: stored },
  });

it('takes a new stored value for a field the person did not edit', () => {
  const { result, rerender } = render({ muscle: '30.1', note: 'a' });
  act(() => result.current[1]((prev) => ({ ...prev, note: 'b' })));
  rerender({ values: { muscle: '31', note: 'a' } });
  expect(result.current[0]).toEqual({ muscle: '31', note: 'b' });
});

it('drops an edit once its stored value changes', () => {
  const { result, rerender } = render({ muscle: '30.1' });
  act(() => result.current[1]((prev) => ({ ...prev, muscle: '30.5' })));
  expect(result.current[0]).toEqual({ muscle: '30.5' });
  rerender({ values: { muscle: '30.5' } });
  rerender({ values: { muscle: '31' } });
  expect(result.current[0]).toEqual({ muscle: '31' });
});

it('keeps what was typed while the earlier value was being saved', () => {
  const { result, rerender } = render({ muscle: '30.1' });
  act(() => result.current[1]((prev) => ({ ...prev, muscle: '30.50' })));
  act(() => result.current[2]());
  act(() => result.current[1]((prev) => ({ ...prev, muscle: '30.7' })));
  rerender({ values: { muscle: '30.5' } });
  expect(result.current[0]).toEqual({ muscle: '30.7' });
});

it('keeps what was typed while the day was loading', () => {
  const { result, rerender } = renderHook(
    ({ values, isLoaded }) => useFieldDrafts(values, '2025-05-02', isLoaded),
    {
      initialProps: {
        values: {} as Record<string, string>,
        isLoaded: false,
      },
    }
  );
  act(() => result.current[1]((prev) => ({ ...prev, muscle: '30.7' })));
  rerender({ values: { muscle: '30.1' }, isLoaded: true });
  expect(result.current[0]).toEqual({ muscle: '30.7' });
});
