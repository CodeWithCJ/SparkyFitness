import { createInstance } from 'i18next';
import {
  getBuiltInSymptomLabels,
  getSymptomNameLabel,
  sortBySymptomLabel,
} from '../../src/utils/symptomLabels';

describe('sortBySymptomLabel', () => {
  it('alphabetizes unsorted mixed-case labels without changing the input', () => {
    const labels = ['Zebra', 'rash', 'ache', 'Ache', 'Bloating'];

    expect(sortBySymptomLabel(labels, (label) => label, 'en-US')).toEqual([
      'ache',
      'Ache',
      'Bloating',
      'rash',
      'Zebra',
    ]);
    expect(labels).toEqual(['Zebra', 'rash', 'ache', 'Ache', 'Bloating']);
  });

  it('sorts built-in translations and literal custom names in the app locale', async () => {
    const i18n = createInstance();
    const headacheTranslation = 'Znak próbny';
    const nauseaTranslation = 'Ból próbny';
    await i18n.init({
      lng: 'pl',
      resources: {
        pl: {
          translation: {
            symptoms: {
              builtIn: {
                headache: headacheTranslation,
                nausea: nauseaTranslation,
              },
            },
          },
        },
      },
    });
    const labels = getBuiltInSymptomLabels(i18n.t);
    const choices = [
      { name: 'nausea', displayName: 'Nausea' },
      { name: 'my_nausea', displayName: 'Nausea' },
      { name: 'headache', displayName: 'Headache' },
      { name: 'custom_neck', displayName: 'ćwiczebny objaw' },
      { name: 'hiccups', displayName: 'czujny test' },
    ];
    const labelFor = (choice: (typeof choices)[number]) =>
      getSymptomNameLabel(labels, choice.name, choice.displayName);

    expect(
      sortBySymptomLabel(choices, labelFor, 'pl-PL').map(labelFor)
    ).toEqual([
      nauseaTranslation,
      'czujny test',
      'ćwiczebny objaw',
      'Nausea',
      headacheTranslation,
    ]);
  });
});
