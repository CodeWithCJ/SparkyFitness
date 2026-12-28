import { createInstance } from 'i18next';
import en from '../../../public/locales/en/translation.json';
import { rawSeriesSummary } from '@/utils/rawStressSeries';

// #3848: the Check-In recent list and the Reports table show this text in
// place of a stored series. Real i18next with the English file, not the
// component mock, so a missing key or a broken plural form fails here.
const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: en } },
  });
});

// Garmin's stored shape: a PostgreSQL array literal of quoted JSON readings.
const series = (readings: number) =>
  `{${Array.from(
    { length: readings },
    (_, i) =>
      `"{\\"time\\":\\"2026-11-20T00:${String(i * 3).padStart(2, '0')}:00+00:00\\",\\"stress_level\\":30}"`
  ).join(',')}}`;

describe('rawSeriesSummary', () => {
  it('has its keys in the English file', () => {
    expect(i18n.exists('measurements.rawSeries')).toBe(true);
    expect(i18n.exists('measurements.rawSeriesReadings_one')).toBe(true);
    expect(i18n.exists('measurements.rawSeriesReadings_other')).toBe(true);
  });

  it('counts the readings with the English plural forms', () => {
    expect(rawSeriesSummary(i18n.t, series(1))).toBe('Data series, 1 reading');
    expect(rawSeriesSummary(i18n.t, series(3))).toBe('Data series, 3 readings');
  });

  it('says only "Data series" when no reading can be read', () => {
    expect(rawSeriesSummary(i18n.t, '6')).toBe('Data series');
    expect(rawSeriesSummary(i18n.t, 42)).toBe('Data series');
  });
});
