import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ExerciseDistanceUnitField from '@/pages/Exercises/ExerciseDistanceUnitField';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue ?? _key,
  }),
}));

describe('ExerciseDistanceUnitField (#4307)', () => {
  it('is offered only to an exercise that logs a time and a distance', () => {
    const { container } = render(
      <ExerciseDistanceUnitField
        id="du"
        modality="weight_distance"
        value={null}
        onChange={() => {}}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the chosen unit, or that it follows the account', () => {
    const field = (value: 'm' | null) => (
      <ExerciseDistanceUnitField
        id="du"
        modality="duration_distance"
        value={value}
        onChange={() => {}}
      />
    );
    const { rerender } = render(field(null));
    expect(screen.getByRole('combobox')).toHaveTextContent(
      'Same as my settings'
    );
    rerender(field('m'));
    expect(screen.getByRole('combobox')).toHaveTextContent('Meters (m)');
  });
});
