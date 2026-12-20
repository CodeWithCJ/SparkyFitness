import { describe, expect, it } from 'vitest';
import {
  CUSTOM_REPORT_EXTRA_METRIC_FEATURES,
  CUSTOM_REPORT_EXTRA_METRIC_KEYS,
  isCustomReportMetricShown,
  isFeatureKey,
  type FeatureKey,
} from '@workspace/shared';

const allOn = () => true;
const turnedOff = (off: FeatureKey) => (key: FeatureKey) => key !== off;

function hiddenWith(isShown: (key: FeatureKey) => boolean) {
  return CUSTOM_REPORT_EXTRA_METRIC_KEYS.filter(
    (key) => !isCustomReportMetricShown(key, isShown)
  );
}

describe('Custom report metrics of an optional feature (#3487)', () => {
  it('ties each extra metric to its feature', () => {
    expect(CUSTOM_REPORT_EXTRA_METRIC_FEATURES).toEqual({
      fastingHours: 'fasting',
      medicationDoses: 'medications',
      medicationAdherence: 'medications',
      glp1DoseMg: 'medications',
      symptomSeverity: 'symptoms',
      peakSymptomSeverity: 'symptoms',
      symptomCount: 'symptoms',
      oralCareSessions: 'oralCare',
      brushingMinutes: 'oralCare',
    });
    const features = Object.values(CUSTOM_REPORT_EXTRA_METRIC_FEATURES).filter(
      (feature): feature is FeatureKey => feature !== undefined
    );
    expect(features.every((feature) => isFeatureKey(feature))).toBe(true);
  });

  it('offers every metric while every feature is on', () => {
    expect(hiddenWith(allOn)).toEqual([]);
  });

  it('leaves out only the symptom metrics while symptoms is off', () => {
    expect(hiddenWith(turnedOff('symptoms'))).toEqual([
      'symptomSeverity',
      'peakSymptomSeverity',
      'symptomCount',
    ]);
  });

  it('keeps the symptom metrics while another feature is off', () => {
    expect(hiddenWith(turnedOff('fasting'))).toEqual(['fastingHours']);
    expect(hiddenWith(turnedOff('medications'))).toEqual([
      'medicationDoses',
      'medicationAdherence',
      'glp1DoseMg',
    ]);
    expect(hiddenWith(turnedOff('oralCare'))).toEqual([
      'oralCareSessions',
      'brushingMinutes',
    ]);
  });
});
