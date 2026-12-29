// Break the transitive import of better-auth (ESM-only), which Jest cannot
// parse; the function under test is pure and never touches these modules.
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({}),
}));

import { buildCheckInMeasurementsPayload } from '@/hooks/CheckIn/useCheckInLogic';
import { CheckInMeasurementsResponse } from '@workspace/shared';

const emptyForm = {
  weight: '',
  neck: '',
  waist: '',
  hips: '',
  steps: '',
  height: '',
  bodyFatPercentage: '',
  muscleMassKg: '',
  boneMassKg: '',
  bodyWaterPercentage: '',
  bmr: '',
};

const dayRecord = (
  overrides: Partial<CheckInMeasurementsResponse>
): CheckInMeasurementsResponse => ({
  id: 'record-1',
  user_id: 'user-1',
  entry_date: '2026-07-14',
  weight: null,
  neck: null,
  waist: null,
  hips: null,
  steps: null,
  height: null,
  body_fat_percentage: null,
  muscle_mass_kg: null,
  bone_mass_kg: null,
  body_water_percentage: null,
  bmr: null,
  created_by_user_id: 'user-1',
  updated_by_user_id: 'user-1',
  updated_at: '2026-07-14T00:00:00Z',
  ...overrides,
});

describe('buildCheckInMeasurementsPayload', () => {
  it('omits fields with no input and nothing recorded on the day', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      { ...emptyForm, weight: '80.5' },
      null
    );

    expect(payload).toEqual({ entry_date: '2026-07-14', weight: 80.5 });
  });

  it('omits untouched empty fields even when other fields are recorded on the day', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      { ...emptyForm, weight: '80.5' },
      dayRecord({ weight: 81 })
    );

    expect(payload).toEqual({ entry_date: '2026-07-14', weight: 80.5 });
    expect(payload).not.toHaveProperty('waist');
    expect(payload).not.toHaveProperty('height');
  });

  it('clears a field recorded on the day when the user empties it', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      emptyForm,
      dayRecord({ waist: 90 })
    );

    expect(payload).toEqual({ entry_date: '2026-07-14', waist: null });
  });

  it('omits loaded measurements when editing another field, even if formatted differently', () => {
    const day = dayRecord({
      weight: 80,
      body_water_percentage: 55.85,
      steps: 0,
      waist: 85,
      bmr: 1600,
    });
    expect(
      buildCheckInMeasurementsPayload(
        '2026-07-14',
        {
          ...emptyForm,
          weight: '80.0',
          bodyWaterPercentage: '55.85',
          steps: '0',
          waist: '86',
          bmr: '1600',
        },
        day
      )
    ).toEqual({ entry_date: '2026-07-14', waist: 86 });
  });

  it('parses steps as an integer', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      { ...emptyForm, steps: '10500' },
      null
    );

    expect(payload).toEqual({ entry_date: '2026-07-14', steps: 10500 });
  });

  it('treats whitespace-only input as empty', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      { ...emptyForm, neck: '   ' },
      null
    );

    expect(payload).toEqual({ entry_date: '2026-07-14' });
  });

  it('omits unparseable input instead of clearing the recorded value', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      { ...emptyForm, weight: 'abc' },
      dayRecord({ weight: 81 })
    );

    expect(payload).toEqual({ entry_date: '2026-07-14' });
  });

  // These shipped unwired: the form rendered inputs the page never fed,
  // so nothing ever reached the payload. Guard the round-trip.
  it('includes the smart-scale composition fields and BMR', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      {
        ...emptyForm,
        muscleMassKg: '34.2',
        boneMassKg: '3.1',
        bodyWaterPercentage: '55.4',
        bmr: '1750',
      },
      null
    );

    expect(payload).toEqual({
      entry_date: '2026-07-14',
      muscle_mass_kg: 34.2,
      bone_mass_kg: 3.1,
      body_water_percentage: 55.4,
      bmr: 1750,
    });
  });

  it('clears a recorded smart-scale field or BMR when the user empties it', () => {
    const payload = buildCheckInMeasurementsPayload(
      '2026-07-14',
      emptyForm,
      dayRecord({ muscle_mass_kg: 34.2, bmr: 1800 })
    );

    expect(payload).toEqual({
      entry_date: '2026-07-14',
      muscle_mass_kg: null,
      bmr: null,
    });
  });
});
