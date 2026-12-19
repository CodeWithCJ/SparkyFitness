import { BLOOD_PRESSURE_CATEGORIES } from '@workspace/shared';

// Friendly display names for health-derived categories whose `type` key is technical.
// Surfaced via custom_categories.display_name, which the web renders as
// `display_name || name` across check-in, reports, and CSV export.
export const HEALTH_TYPE_DISPLAY_NAMES: Record<string, string> = {
  HRV: 'HRV (RMSSD)',
  HRV_SDNN: 'HRV (SDNN)',
  [BLOOD_PRESSURE_CATEGORIES.systolic]: 'Blood Pressure (Systolic)',
  [BLOOD_PRESSURE_CATEGORIES.diastolic]: 'Blood Pressure (Diastolic)',
};
