import { localizeExerciseTaxonomyValue } from '../../src/localization/exerciseTaxonomy';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

describe('localizeExerciseTaxonomyValue', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it.each([
    ['category', 'strength', 'Strength'],
    ['modality', 'weight_reps', 'Weight & Reps'],
    ['level', 'beginner', 'Beginner'],
    ['force', 'push', 'Push'],
    ['mechanic', 'compound', 'Compound'],
    ['muscle', 'abdominals', 'Abdominals'],
    ['muscle', 'lower back', 'Lower Back'],
    ['muscle', 'quadriceps', 'Quadriceps'],
    ['equipment', 'barbell', 'Barbell'],
    ['equipment', 'e-z curl bar', 'E-Z Curl Bar'],
    ['equipment', 'body only', 'Body Only'],
  ] as const)(
    'localizes known %s values in English',
    (kind, value, expected) => {
      expect(
        localizeExerciseTaxonomyValue(i18n.t.bind(i18n), kind, value)
      ).toBe(expected);
    }
  );

  it('localizes known values in Polish and Spanish and reacts to runtime language changes', async () => {
    const t = i18n.t.bind(i18n);
    expect(localizeExerciseTaxonomyValue(t, 'category', 'strength')).toBe(
      'Strength'
    );
    await i18n.changeLanguage('pl');
    expect(localizeExerciseTaxonomyValue(t, 'category', 'strength')).toBe(
      catalogText('pl', 'workout.categoryStrength')
    );
    expect(localizeExerciseTaxonomyValue(t, 'modality', 'weight_reps')).toBe(
      catalogText('pl', 'workout.modalityWeightReps')
    );
    expect(localizeExerciseTaxonomyValue(t, 'level', 'beginner')).toBe(
      catalogText('pl', 'workout.levelBeginner')
    );
    expect(localizeExerciseTaxonomyValue(t, 'force', 'push')).toBe(
      catalogText('pl', 'workout.forcePush')
    );
    expect(localizeExerciseTaxonomyValue(t, 'mechanic', 'compound')).toBe(
      catalogText('pl', 'workout.mechanicCompound')
    );
    await i18n.changeLanguage('es');
    expect(localizeExerciseTaxonomyValue(t, 'category', 'strength')).toBe(
      catalogText('es', 'workout.categoryStrength')
    );
    expect(localizeExerciseTaxonomyValue(t, 'modality', 'weight_reps')).toBe(
      catalogText('es', 'workout.modalityWeightReps')
    );
    expect(localizeExerciseTaxonomyValue(t, 'level', 'beginner')).toBe(
      catalogText('es', 'workout.levelBeginner')
    );
    expect(localizeExerciseTaxonomyValue(t, 'force', 'push')).toBe(
      catalogText('es', 'workout.forcePush')
    );
    expect(localizeExerciseTaxonomyValue(t, 'mechanic', 'compound')).toBe(
      catalogText('es', 'workout.mechanicCompound')
    );
    await i18n.changeLanguage('en');
    expect(localizeExerciseTaxonomyValue(t, 'category', 'strength')).toBe(
      'Strength'
    );
  });

  it('normalizes known values but preserves unknown values literally', () => {
    const t = i18n.t.bind(i18n);
    expect(localizeExerciseTaxonomyValue(t, 'category', ' Strength ')).toBe(
      'Strength'
    );
    expect(localizeExerciseTaxonomyValue(t, 'level', 'BEGINNER')).toBe(
      'Beginner'
    );
    expect(
      localizeExerciseTaxonomyValue(t, 'category', 'My Custom Category')
    ).toBe('My Custom Category');
    expect(localizeExerciseTaxonomyValue(t, 'mechanic', 'My Mechanic')).toBe(
      'My Mechanic'
    );
    expect(localizeExerciseTaxonomyValue(t, 'category', null)).toBe('');
    expect(localizeExerciseTaxonomyValue(t, 'category', undefined)).toBe('');
    expect(localizeExerciseTaxonomyValue(t, 'category', '')).toBe('');
  });
});
