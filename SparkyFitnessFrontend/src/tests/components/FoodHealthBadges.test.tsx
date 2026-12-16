import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { FoodHealthScore, FrontOfPackRegion } from '@workspace/shared';
import FoodHealthBadges from '@/components/FoodHealthBadges';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockRegion: FrontOfPackRegion = 'none';
let mockNutriScoreEnabled = true;
let mockActingOnBehalf = false;
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    frontOfPackRegion: mockRegion,
  }),
}));
// Mirrors useWebFeatures.isShown: the owner's switch, ignored for a delegate.
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: (key: string) =>
      key === 'nutriScore' && (mockNutriScoreEnabled || mockActingOnBehalf),
  }),
}));

const healthScore: FoodHealthScore = {
  nutri_score: { grade: 'e', score: 21, source: 'computed' },
  warnings: {
    brazil: ['saturated_fat', 'sodium'],
    chile: ['calories'],
    mexico: [],
  },
};

describe('FoodHealthBadges', () => {
  beforeEach(() => {
    mockNutriScoreEnabled = true;
    mockActingOnBehalf = false;
  });

  it("shows the grade to a delegate even while the owner's switch is off", () => {
    mockRegion = 'none';
    mockNutriScoreEnabled = false;
    mockActingOnBehalf = true;
    render(<FoodHealthBadges healthScore={healthScore} />);
    expect(screen.getByTestId('nutri-score-badge')).toBeInTheDocument();
  });

  it('hides the Nutri-Score badge while the feature is off', () => {
    mockRegion = 'none';
    mockNutriScoreEnabled = false;
    const { container } = render(
      <FoodHealthBadges healthScore={healthScore} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the regional warnings while the Nutri-Score preference is off', () => {
    mockRegion = 'brazil';
    mockNutriScoreEnabled = false;
    render(<FoodHealthBadges healthScore={healthScore} />);
    expect(screen.queryByTestId('nutri-score-badge')).toBeNull();
    expect(screen.getAllByTestId('front-of-pack-warning')).toHaveLength(2);
  });

  it('shows only the Nutri-Score when no region is selected', () => {
    mockRegion = 'none';
    render(<FoodHealthBadges healthScore={healthScore} />);
    expect(screen.getByTestId('nutri-score-badge')).toHaveAccessibleName(
      'Nutri-Score E (calculated from nutrients)'
    );
    expect(screen.queryByTestId('front-of-pack-warning')).toBeNull();
  });

  it("shows the selected region's warnings", () => {
    mockRegion = 'brazil';
    render(<FoodHealthBadges healthScore={healthScore} />);
    expect(
      screen.getAllByTestId('front-of-pack-warning').map((w) => w.textContent)
    ).toEqual(['High in saturated fat', 'High in sodium']);
  });

  it('renders nothing without a grade or a warning for the region', () => {
    mockRegion = 'mexico';
    const { container } = render(
      <FoodHealthBadges healthScore={{ ...healthScore, nutri_score: null }} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
