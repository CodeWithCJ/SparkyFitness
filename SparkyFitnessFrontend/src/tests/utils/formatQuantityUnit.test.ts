import { createInstance } from 'i18next';
import { formatQuantityUnit } from '@/utils/formatQuantityUnit';
import en from '../../../public/locales/en/translation.json';

const i18n = createInstance();
void i18n.init({
  lng: 'en',
  resources: { en: { translation: en } },
  interpolation: { escapeValue: false },
});
const t = i18n.t.bind(i18n);

describe('formatQuantityUnit (#2958)', () => {
  it('pluralises the serving unit of a linked meal', () => {
    expect(formatQuantityUnit(t, 2, 'serving')).toBe('2 servings');
    expect(formatQuantityUnit(t, 1, 'serving')).toBe('1 serving');
    expect(formatQuantityUnit(t, 0.5, 'serving')).toBe('0.5 servings');
  });

  it('leaves other units as stored', () => {
    expect(formatQuantityUnit(t, 250, 'g')).toBe('250 g');
    expect(formatQuantityUnit(t, 2, 'piece')).toBe('2 piece');
    expect(formatQuantityUnit(t, '', 'serving')).toBe('serving');
  });
});
