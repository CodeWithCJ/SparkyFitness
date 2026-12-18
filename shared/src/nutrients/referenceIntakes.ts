import type { MenstruationStatus } from './menstruationStatus.ts';

// Reference intakes for the six built-in nutrients that the D-A-CH and EFSA
// options calculate (sodium, potassium, calcium, iron, vitamin A, vitamin C).
// Each row starts at its age group's lower bound in years; a person below the
// youngest group gets null here and the caller falls back to RDA Standard.
//
// D-A-CH: "DGE/ÖGE-Referenzwerte für die Nährstoffzufuhr", 3rd edition
// (September 2025), one page per nutrient at
// https://www.dge.de/wissenschaft/referenzwerte/ (read 2026-12-05). Year each
// value was derived ("Stand Ableitung"): sodium 2016, potassium 2016,
// calcium 2013, iron 2023, vitamin A 2020, vitamin C 2015.
//
// EFSA: "Dietary Reference Values for nutrients – Summary report", EFSA
// Supporting Publications 2017:e15121, doi 10.2903/sp.efsa.2017.e15121
// (tables 5, 7, 9 and 11); sodium from "Dietary reference values for sodium",
// EFSA Journal 2019;17(9):5778, doi 10.2903/j.efsa.2019.5778. EFSA states
// vitamin A in µg retinol equivalents (RE), D-A-CH in µg retinol activity
// equivalents (RAE); the values are used as published.

type Sex = 'male' | 'female';

interface ReferenceRow {
  from: number; // age in years, inclusive
  sodium: number; // mg
  potassium: number; // mg
  calcium: number; // mg
  vitaminA: Record<Sex, number>; // µg
  vitaminC: Record<Sex, number>; // mg
}

export interface ReferenceMineralTargets {
  sodium: number;
  potassium: number;
  calcium: number;
  iron: number;
}

export interface ReferenceVitaminTargets {
  vitamin_a: number;
  vitamin_c: number;
}

function rowFor(
  rows: readonly ReferenceRow[],
  age: number
): { row: ReferenceRow; group: number } | null {
  for (let group = rows.length - 1; group >= 0; group--) {
    const row = rows[group];
    if (row && age >= row.from) return { row, group };
  }
  return null;
}

// Age groups 10–12, 13–14, 15–18, 19–24, 25–50, 51–64, 65+.
const DACH: readonly ReferenceRow[] = [
  {
    from: 10,
    sodium: 1100,
    potassium: 2900,
    calcium: 1100,
    vitaminA: { male: 600, female: 600 },
    vitaminC: { male: 65, female: 65 },
  },
  {
    from: 13,
    sodium: 1400,
    potassium: 3600,
    calcium: 1200,
    vitaminA: { male: 800, female: 700 },
    vitaminC: { male: 85, female: 85 },
  },
  {
    from: 15,
    sodium: 1500,
    potassium: 4000,
    calcium: 1200,
    vitaminA: { male: 950, female: 800 },
    vitaminC: { male: 105, female: 90 },
  },
  {
    from: 19,
    sodium: 1500,
    potassium: 4000,
    calcium: 1000,
    vitaminA: { male: 850, female: 700 },
    vitaminC: { male: 110, female: 95 },
  },
  {
    from: 25,
    sodium: 1500,
    potassium: 4000,
    calcium: 1000,
    vitaminA: { male: 850, female: 700 },
    vitaminC: { male: 110, female: 95 },
  },
  {
    from: 51,
    sodium: 1500,
    potassium: 4000,
    calcium: 1000,
    vitaminA: { male: 850, female: 700 },
    vitaminC: { male: 110, female: 95 },
  },
  {
    from: 65,
    sodium: 1500,
    potassium: 4000,
    calcium: 1000,
    vitaminA: { male: 800, female: 700 },
    vitaminC: { male: 110, female: 95 },
  },
];

// D-A-CH iron (DGE iron table and its footnotes c and d). Boys 10–12: 14 mg,
// then 11 mg. Girls 10–12: 14 mg, 16 mg once periods are regular. Women 13–64:
// 16 mg while menstruating, 11 mg without periods for another reason (e.g.
// continuous oral contraceptives, early perimenopause), 14 mg postmenopausal
// from 25 (the table has no postmenopausal row before 25, so footnote d's
// 11 mg applies). 65+: 14 mg. Not set: the table value by age, premenopausal
// up to 50 and postmenopausal from 51.
function dachIron(
  group: number,
  sex: Sex,
  status: MenstruationStatus | null | undefined
): number {
  if (sex === 'male') return group === 0 ? 14 : 11;
  if (group === 0) return status === 'menstruating' ? 16 : 14;
  if (group === 6) return 14;
  if (status === 'menstruating') return 16;
  if (status === 'not_menstruating') return 11;
  if (status === 'postmenopausal') return group >= 4 ? 14 : 11;
  return group === 5 ? 14 : 16;
}

// Age groups 11–14, 15–17, 18–24, 25+ (sodium: 2.0 g for 11–17 and adults).
const EFSA: readonly ReferenceRow[] = [
  {
    from: 11,
    sodium: 2000,
    potassium: 2700,
    calcium: 1150,
    vitaminA: { male: 600, female: 600 },
    vitaminC: { male: 70, female: 70 },
  },
  {
    from: 15,
    sodium: 2000,
    potassium: 3500,
    calcium: 1150,
    vitaminA: { male: 750, female: 650 },
    vitaminC: { male: 100, female: 90 },
  },
  {
    from: 18,
    sodium: 2000,
    potassium: 3500,
    calcium: 1000,
    vitaminA: { male: 750, female: 650 },
    vitaminC: { male: 110, female: 95 },
  },
  {
    from: 25,
    sodium: 2000,
    potassium: 3500,
    calcium: 950,
    vitaminA: { male: 750, female: 650 },
    vitaminC: { male: 110, female: 95 },
  },
];

// EFSA iron uses its own age groups (7–11, 12–17, 18+): 11 mg for boys and
// men; girls 11 mg up to 11 and 13 mg at 12–17; women 16 mg premenopausal and
// 11 mg postmenopausal. EFSA has no separate value for women without periods
// before the menopause; they get the postmenopausal value. Not set: 16 mg up
// to 50 and 11 mg from 51, like RDA Standard's age split.
function efsaIron(
  age: number,
  sex: Sex,
  status: MenstruationStatus | null | undefined
): number {
  if (sex === 'male' || age < 12) return 11;
  if (age < 18) return 13;
  if (status === 'menstruating') return 16;
  if (status === 'not_menstruating' || status === 'postmenopausal') return 11;
  return age <= 50 ? 16 : 11;
}

export function dachMineralTargets(
  age: number,
  sex: Sex,
  status: MenstruationStatus | null | undefined
): ReferenceMineralTargets | null {
  const match = rowFor(DACH, age);
  if (!match) return null;
  const { row, group } = match;
  return {
    sodium: row.sodium,
    potassium: row.potassium,
    calcium: row.calcium,
    iron: dachIron(group, sex, status),
  };
}

export function dachVitaminTargets(
  age: number,
  sex: Sex
): ReferenceVitaminTargets | null {
  const match = rowFor(DACH, age);
  if (!match) return null;
  return {
    vitamin_a: match.row.vitaminA[sex],
    vitamin_c: match.row.vitaminC[sex],
  };
}

export function efsaMineralTargets(
  age: number,
  sex: Sex,
  status: MenstruationStatus | null | undefined
): ReferenceMineralTargets | null {
  const match = rowFor(EFSA, age);
  if (!match) return null;
  const { row } = match;
  return {
    sodium: row.sodium,
    potassium: row.potassium,
    calcium: row.calcium,
    iron: efsaIron(age, sex, status),
  };
}

export function efsaVitaminTargets(
  age: number,
  sex: Sex
): ReferenceVitaminTargets | null {
  const match = rowFor(EFSA, age);
  if (!match) return null;
  return {
    vitamin_a: match.row.vitaminA[sex],
    vitamin_c: match.row.vitaminC[sex],
  };
}
