import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecipeDetailsView } from '@/components/recipes/RecipeDetailsView';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

describe('RecipeDetailsView', () => {
  it('renders nothing for a plain meal', () => {
    const { container } = render(
      <RecipeDetailsView meal={{ name: 'Toast', tags: [], recipe_steps: [] }} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows times, tags, numbered steps with sections, timers and the source', () => {
    render(
      <RecipeDetailsView
        meal={{
          name: 'Pasta',
          prep_minutes: 10,
          cook_minutes: 15,
          tags: ['Dinner'],
          source_url: 'https://example.com/pasta',
          recipe_steps: [
            { text: 'Make the sauce', section: 'Sauce', timer_seconds: 600 },
            { text: 'Cook the pasta', section: null, timer_seconds: 90 },
          ],
        }}
      />
    );
    expect(screen.getByText(/Total 25 min/)).toBeInTheDocument();
    expect(screen.getByText('Dinner')).toBeInTheDocument();
    expect(screen.getByText('Sauce')).toBeInTheDocument();
    expect(screen.getByText('Make the sauce')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('10 min')).toBeInTheDocument();
    expect(screen.getByText('1 min 30 s')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /original recipe/i });
    expect(link).toHaveAttribute('href', 'https://example.com/pasta');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});

describe('RecipeDetailsView scaler', () => {
  it('scales ingredient amounts to the chosen servings', () => {
    render(
      <RecipeDetailsView
        meal={{
          name: 'Salmon',
          tags: ['Dinner'],
          total_servings: 2,
          foods: [
            { id: 'a', food_name: 'Salmon', quantity: 250, unit: 'g' },
            { id: 'b', food_name: 'Olive oil', quantity: 15, unit: 'ml' },
          ],
        }}
      />
    );
    expect(screen.getByText('250 g')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More servings' }));
    fireEvent.click(screen.getByRole('button', { name: 'More servings' }));
    expect(screen.getByText('500 g')).toBeInTheDocument();
    expect(screen.getByText('30 ml')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText('250 g')).toBeInTheDocument();
  });
});
