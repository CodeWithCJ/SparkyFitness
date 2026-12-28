import { act, fireEvent, render, screen } from '@testing-library/react';
import { CookModeDialog } from '@/components/recipes/CookModeDialog';
import { playIntervalCue } from '@/utils/workoutSounds';
import type { Meal } from '@/types/meal';

jest.mock('@/utils/workoutSounds', () => ({ playIntervalCue: jest.fn() }));
jest.mock('@/components/ui/MarkdownView', () => ({
  MarkdownView: ({ children }: { children: string }) => <p>{children}</p>,
}));

const meal: Partial<Meal> = {
  name: 'Lemon Salmon',
  total_servings: 2,
  recipe_steps: [
    { text: 'Season the fish.', section: null, timer_seconds: null },
    { text: 'Rest it.', section: null, timer_seconds: 90 },
  ],
  foods: [
    {
      food_id: 'f1',
      variant_id: 'v1',
      quantity: 400,
      unit: 'g',
      food_name: 'Salmon',
      serving_size: 100,
      serving_unit: 'g',
    } as NonNullable<Meal['foods']>[number],
  ],
};

describe('CookModeDialog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(() => jest.useRealTimers());

  it('steps through the recipe and rings a saved step timer once', () => {
    const onOpenChange = jest.fn();
    render(<CookModeDialog open onOpenChange={onOpenChange} meal={meal} />);
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('1:30')).toBeTruthy();

    fireEvent.click(screen.getByText('Start timer'));
    act(() => {
      jest.advanceTimersByTime(92_000);
    });
    expect(playIntervalCue).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Time is up')).toBeTruthy();

    fireEvent.click(screen.getByText('Done cooking'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('scales and ticks off ingredients', () => {
    render(<CookModeDialog open onOpenChange={jest.fn()} meal={meal} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Ingredients' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Ingredients' }));
    expect(screen.getByText('400 g')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('More servings'));
    expect(screen.getByText('600 g')).toBeTruthy();
    const box = screen.getByRole('checkbox');
    fireEvent.click(box);
    expect(box.getAttribute('aria-checked')).toBe('true');
  });
});
