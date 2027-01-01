import {
  MAX_MEASURED_BMR_KCAL,
  MIN_MEASURED_BMR_KCAL,
} from '../constants/calorieConstants.ts';
import {
  BODY_SCAN_FIELDS,
  type BodyCompositionScan,
  type BodyScanDestination,
  type BodyScanField,
  type BodyScanMassUnit,
  type ImportBodyCompositionBody,
} from '../schemas/api/BodyCompositionScan.api.zod.ts';
import { energyFromKcal, energyToKcal, type EnergyUnit } from './energyUnit.ts';
import { isDayString } from './timezone.ts';

/** Where a scanned value is saved. */
export type BodyScanTarget =
  | {
      kind: 'check_in';
      column: 'weight' | 'body_fat_percentage' | 'bmr';
    }
  | {
      kind: 'custom';
      /** The category's stored name, which syncs and lookups go by. */
      name: string;
      /** What the person sees. */
      displayName: string;
      unit: string;
    };

/**
 * Skeletal muscle mass is only part of the muscle mass a scale reports
 * (`muscle_mass_kg`), and body water is printed as a mass, not the percentage
 * of `body_water_percentage`, so both have a measurement of their own. "Visceral
 * Fat Level" is the category Garmin already fills; an area is another scale.
 */
export const BODY_SCAN_TARGETS: Readonly<
  Record<BodyScanField, BodyScanTarget>
> = {
  weight: { kind: 'check_in', column: 'weight' },
  body_fat_percentage: { kind: 'check_in', column: 'body_fat_percentage' },
  body_fat_mass: {
    kind: 'custom',
    name: 'body_fat_mass',
    displayName: 'Body Fat Mass',
    unit: 'kg',
  },
  skeletal_muscle_mass: {
    kind: 'custom',
    name: 'skeletal_muscle_mass',
    displayName: 'Skeletal Muscle Mass',
    unit: 'kg',
  },
  total_body_water: {
    kind: 'custom',
    name: 'total_body_water',
    displayName: 'Total Body Water',
    unit: 'kg',
  },
  visceral_fat_level: {
    kind: 'custom',
    name: 'Visceral Fat Level',
    displayName: 'Visceral Fat Level',
    unit: 'N/A',
  },
  visceral_fat_area: {
    kind: 'custom',
    name: 'visceral_fat_area',
    displayName: 'Visceral Fat Area',
    unit: 'cm²',
  },
  bmr: { kind: 'check_in', column: 'bmr' },
  lean_body_mass: {
    kind: 'custom',
    name: 'lean_body_mass',
    displayName: 'Lean Body Mass',
    unit: 'kg',
  },
  dry_lean_mass: {
    kind: 'custom',
    name: 'dry_lean_mass',
    displayName: 'Dry Lean Mass',
    unit: 'kg',
  },
  intracellular_water: {
    kind: 'custom',
    name: 'intracellular_water',
    displayName: 'Intracellular Water',
    unit: 'kg',
  },
  extracellular_water: {
    kind: 'custom',
    name: 'extracellular_water',
    displayName: 'Extracellular Water',
    unit: 'kg',
  },
  ecw_tbw_ratio: {
    kind: 'custom',
    name: 'ecw_tbw_ratio',
    displayName: 'ECW/TBW Ratio',
    unit: 'N/A',
  },
  smi: { kind: 'custom', name: 'smi', displayName: 'SMI', unit: 'kg/m²' },
};

/** Read, but off until the person turns one on or has a measurement for it. */
const OPTIONAL_FIELDS: ReadonlySet<BodyScanField> = new Set([
  'lean_body_mass',
  'dry_lean_mass',
  'intracellular_water',
  'extracellular_water',
  'ecw_tbw_ratio',
  'smi',
]);

const MASS_FIELDS: ReadonlySet<BodyScanField> = new Set([
  'weight',
  'body_fat_mass',
  'skeletal_muscle_mass',
  'total_body_water',
  'lean_body_mass',
  'dry_lean_mass',
  'intracellular_water',
  'extracellular_water',
]);

export const isBodyScanMass = (field: BodyScanField): boolean =>
  MASS_FIELDS.has(field);

const KG_PER_LB = 0.45359237;

/** A printed value in the unit it is stored in. */
export const bodyScanToStored = (
  field: BodyScanField,
  value: number,
  unit: BodyScanMassUnit
): number =>
  isBodyScanMass(field) && unit === 'lb'
    ? Math.round(value * KG_PER_LB * 1000) / 1000
    : value;

/** A stored value in the sheet's unit, for showing beside a printed one. */
export const bodyScanFromStored = (
  field: BodyScanField,
  value: number,
  unit: BodyScanMassUnit,
  energyUnit: EnergyUnit = 'kcal'
): number => {
  if (field === 'bmr' && energyUnit === 'kJ') {
    return Math.round(energyFromKcal(value, energyUnit));
  }
  const shown =
    isBodyScanMass(field) && unit === 'lb' ? value / KG_PER_LB : value;
  // A ratio such as ECW/TBW differs in its third decimal.
  const scale = shown < 1 ? 1000 : 10;
  return Math.round(shown * scale) / scale;
};

/** Stored values this close are the same reading, converted and rounded. */
export const isSameStoredValue = (saved: number, value: number): boolean =>
  Math.abs(saved - value) < (value < 1 ? 0.0005 : 0.05);

// Stored units. Wide on purpose: they catch a misread digit or a wrong unit,
// not an unusual body.
const STORED_LIMITS: Readonly<Record<BodyScanField, [number, number]>> = {
  weight: [20, 500],
  body_fat_percentage: [1, 80],
  body_fat_mass: [0.5, 400],
  skeletal_muscle_mass: [3, 150],
  total_body_water: [5, 250],
  visceral_fat_level: [1, 60],
  visceral_fat_area: [1, 600],
  bmr: [MIN_MEASURED_BMR_KCAL, MAX_MEASURED_BMR_KCAL],
  lean_body_mass: [10, 300],
  dry_lean_mass: [2, 100],
  intracellular_water: [3, 150],
  extracellular_water: [2, 120],
  ecw_tbw_ratio: [0.2, 0.6],
  smi: [2, 25],
};

/** Whether a stored value is one a person could have. */
export const isPlausibleBodyScanValue = (
  field: BodyScanField,
  stored: number
): boolean => {
  const [min, max] = STORED_LIMITS[field];
  return stored >= min && stored <= max;
};

/** The parts of a custom category the import looks at. */
export interface BodyScanCategory {
  id: string;
  name: string;
  display_name?: string | null;
  measurement_type: string;
  data_type?: string | null;
  frequency?: string | null;
  is_archived?: boolean | null;
}

export type BodyScanCategoryMatch<C extends BodyScanCategory> =
  | { kind: 'existing'; category: C }
  | { kind: 'new' }
  /**
   * There is one of that name whose values are text, or a mass not in kg (the
   * web and the app store those differently, so a number added to it could be
   * read in the wrong unit), or one that keeps more than one value a day.
   */
  | { kind: 'unusable'; category: C };

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

const findByName = <C extends BodyScanCategory>(
  categories: readonly C[],
  name: string
): C | undefined =>
  categories.find((c) => sameName(c.name, name)) ??
  categories.find((c) => sameName(c.display_name ?? '', name));

const MASS_UNITS = ['kg', 'lb', 'lbs'];

/** Whether a scanned value can be saved in a measurement. */
function categoryTakes(
  field: BodyScanField,
  category: BodyScanCategory
): boolean {
  if (!['numeric', 'integer'].includes(category.data_type ?? 'numeric')) {
    return false;
  }
  // The import writes one value per day; an hourly or every-reading
  // measurement would get it at midnight, beside its own readings.
  if ((category.frequency ?? 'Daily') !== 'Daily') return false;
  const unit = category.measurement_type.trim().toLowerCase();
  return isBodyScanMass(field) ? unit === 'kg' : !MASS_UNITS.includes(unit);
}

/** The name typed for a new measurement, or null for the usual one. */
const typedName = (
  field: BodyScanField,
  destination?: BodyScanDestination
): string | null => {
  const target = BODY_SCAN_TARGETS[field];
  return target.kind === 'custom' &&
    destination &&
    'name' in destination &&
    !sameName(destination.name, target.displayName)
    ? destination.name
    : null;
};

/** What a measurement created for this value is called. */
export function bodyScanNewCategory(
  field: BodyScanField,
  destination?: BodyScanDestination
): { name: string; displayName: string } {
  const target = BODY_SCAN_TARGETS[field];
  const typed = typedName(field, destination);
  // A name the person typed is both the identifier and what they see.
  if (typed !== null) return { name: typed, displayName: typed };
  return target.kind === 'custom'
    ? { name: target.name, displayName: target.displayName }
    : { name: field, displayName: field };
}

/**
 * The person's measurement a custom value belongs to: the one they picked, else
 * the one with the value's identifier (which syncs use too) or usual name.
 */
export function matchBodyScanCategory<C extends BodyScanCategory>(
  field: BodyScanField,
  categories: readonly C[],
  destination?: BodyScanDestination
): BodyScanCategoryMatch<C> {
  const target = BODY_SCAN_TARGETS[field];
  if (target.kind !== 'custom') return { kind: 'new' };
  const active = categories.filter((c) => !c.is_archived);
  const typed = typedName(field, destination);
  const picked =
    destination && 'category_id' in destination
      ? active.find((c) => c.id === destination.category_id)
      : undefined;
  const category = typed
    ? findByName(active, typed)
    : (picked ??
      findByName(active, target.name) ??
      findByName(active, target.displayName));
  if (!category) return { kind: 'new' };
  return categoryTakes(field, category)
    ? { kind: 'existing', category }
    : { kind: 'unusable', category };
}

export interface BodyScanDestinationOptions {
  /** The name a new measurement would get, or null when it is taken. */
  createName: string | null;
  existing: { id: string; label: string }[];
}

/** What the picker offers for one value, narrowed by what was typed. */
export function bodyScanDestinationOptions(
  field: BodyScanField,
  categories: readonly BodyScanCategory[],
  query: string
): BodyScanDestinationOptions {
  const target = BODY_SCAN_TARGETS[field];
  if (target.kind !== 'custom') return { createName: null, existing: [] };
  const active = categories.filter((c) => !c.is_archived);
  const typed = query.trim().slice(0, 50);
  const wanted = typed.toLowerCase();
  const name = typed || target.displayName;
  const taken =
    findByName(active, name) ??
    (sameName(name, target.displayName)
      ? findByName(active, target.name)
      : undefined);
  return {
    createName: taken ? null : name,
    existing: active
      .filter((c) => categoryTakes(field, c))
      .map((c) => ({ id: c.id, label: c.display_name || c.name }))
      .filter((c) => c.label.toLowerCase().includes(wanted))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}

const dayOf = (year: number, month: number, day: number): string | null => {
  const text = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isDayString(text) ? text : null;
};

/**
 * Reads the test date a sheet printed. Day and month order differs by country
 * and most sheets do not say which they use, so a date that works both ways
 * comes back with the other reading as `alternative`. A reading after `today`
 * is ruled out. `isoGuess` is the model's own reading: it breaks a tie, and is
 * used alone when the printed text has no plain numbers (a written month).
 */
export function readPrintedTestDate(
  printed: string | null,
  isoGuess: string | null,
  today: string
): { date: string | null; alternative: string | null } {
  const past = (day: string | null): day is string =>
    day !== null && day <= today;
  const guess = isoGuess && isDayString(isoGuess) ? isoGuess : null;
  const text = printed?.trim() ?? '';

  const yearFirst = /^(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})(?!\d)/.exec(text);
  if (yearFirst) {
    const day = dayOf(
      Number(yearFirst[1]),
      Number(yearFirst[2]),
      Number(yearFirst[3])
    );
    return { date: past(day) ? day : null, alternative: null };
  }

  const yearLast =
    /^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4}|\d{2})(?!\d)/.exec(text);
  if (yearLast) {
    const [first, second] = [Number(yearLast[1]), Number(yearLast[2])];
    const rawYear = yearLast[3] ?? '';
    const year = Number(rawYear) + (rawYear.length === 2 ? 2000 : 0);
    const readings = [
      ...new Set([dayOf(year, first, second), dayOf(year, second, first)]),
    ].filter(past);
    if (readings.length < 2) {
      return { date: readings[0] ?? null, alternative: null };
    }
    const [monthFirst, dayFirst] = readings as [string, string];
    return guess === dayFirst
      ? { date: dayFirst, alternative: monthFirst }
      : { date: monthFirst, alternative: dayFirst };
  }

  // A day and month with no year: the model's year would be a guess.
  if (/^\d{1,2}\s*[./-]\s*\d{1,2}(?!\d)/.test(text)) {
    return { date: null, alternative: null };
  }

  return { date: past(guess) ? guess : null, alternative: null };
}

/** Why a value cannot be saved as it stands. */
export type BodyScanBlock =
  | 'not_a_number'
  | 'out_of_range'
  | 'category_unit'
  /** An earlier value on this sheet already goes to the same measurement. */
  | 'same_destination';

/** Something to compare with the sheet; it does not stop the save. */
export type BodyScanWarning = 'fat_mismatch' | 'above_weight';

export interface BodyScanRow {
  field: BodyScanField;
  target: BodyScanTarget;
  /** The custom measurement does not exist yet and is created on save. */
  isNew: boolean;
  /** The custom measurement it goes to; null for a check-in field. */
  destination: { categoryId: string | null; name: string } | null;
  /** What the person picked, sent with the import. */
  picked?: BodyScanDestination;
  /** What is in the box, as typed or scanned. */
  text: string;
  /** The value in its stored unit, or null while the text is not a number. */
  stored: number | null;
  /** The day's saved value in the sheet's unit, when it differs. */
  existing: number | null;
  /** The day already holds this very value. */
  alreadySaved: boolean;
  blocked: BodyScanBlock | null;
  warning: BodyScanWarning | null;
  included: boolean;
}

export interface BodyScanReview {
  values: BodyCompositionScan['values'];
  massUnit: BodyScanMassUnit;
  /** Corrections typed by the person, by field. */
  edits: Partial<Record<BodyScanField, string>>;
  /** Switches the person touched on values the day does not have yet. */
  choices: Partial<Record<BodyScanField, boolean>>;
  /**
   * Switches turned on to replace a value the day already has. Kept apart so
   * the caller can drop them when the day changes and keep the rest.
   */
  replaceChoices?: Partial<Record<BodyScanField, boolean>>;
  categories: readonly BodyScanCategory[];
  /** Measurements the person picked, by field. */
  destinations?: Partial<Record<BodyScanField, BodyScanDestination>>;
  /** The unit BMR is shown and typed in; the sheet prints kcal. */
  energyUnit?: EnergyUnit;
  /** What the chosen day already holds, in stored units. */
  dayValues: Partial<Record<BodyScanField, number>>;
}

const parseTyped = (text: string): number | null => {
  const clean = text.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(clean)) return null;
  const value = Number(clean);
  return value > 0 ? value : null;
};

/** Body fat % worked out from the masses may round this far from the printed one. */
const FAT_TOLERANCE_POINTS = 0.5;

/**
 * The preview's rows. A value starts included unless the day already has one
 * for it: that is kept until the person turns the row on, which replaces it.
 */
export function planBodyScanImport(review: BodyScanReview): BodyScanRow[] {
  const { values, massUnit, edits, choices, categories, dayValues } = review;
  const destinations = review.destinations ?? {};
  const replaceChoices = review.replaceChoices ?? {};
  const energyUnit = review.energyUnit ?? 'kcal';
  const taken = new Set<string>();
  const textOf = (field: BodyScanField) => {
    const edited = edits[field];
    if (edited !== undefined) return edited;
    const scanned = values[field];
    if (scanned === undefined) return '';
    return String(
      field === 'bmr' && energyUnit === 'kJ'
        ? Math.round(energyFromKcal(scanned, energyUnit))
        : scanned
    );
  };
  const numberOf = (field: BodyScanField) => parseTyped(textOf(field));

  const weight = numberOf('weight');
  const fatPercent = bodyFatFromMasses(numberOf('body_fat_mass'), weight);
  const printedFat = numberOf('body_fat_percentage');
  const fatMismatch =
    fatPercent !== null &&
    printedFat !== null &&
    Math.abs(fatPercent - printedFat) > FAT_TOLERANCE_POINTS;

  return BODY_SCAN_FIELDS.filter((field) => values[field] !== undefined).map(
    (field): BodyScanRow => {
      const target = BODY_SCAN_TARGETS[field];
      const rawPicked = destinations[field];
      const picked =
        rawPicked &&
        'category_id' in rawPicked &&
        !categories.some(
          (c) => !c.is_archived && c.id === rawPicked.category_id
        )
          ? undefined
          : rawPicked;
      const match = matchBodyScanCategory(field, categories, picked);
      let destination: BodyScanRow['destination'] = null;
      if (target.kind === 'custom') {
        destination =
          match.kind === 'new'
            ? {
                categoryId: null,
                name:
                  picked && 'name' in picked ? picked.name : target.displayName,
              }
            : {
                categoryId: match.category.id,
                name: match.category.display_name || match.category.name,
              };
      }
      const printed = numberOf(field);
      let stored =
        printed === null ? null : bodyScanToStored(field, printed, massUnit);
      if (field === 'bmr' && energyUnit === 'kJ' && printed !== null) {
        // An untouched value is kept exactly, not converted there and back.
        stored =
          edits.bmr === undefined
            ? (values.bmr ?? null)
            : Math.round(energyToKcal(printed, energyUnit) * 1000) / 1000;
      }
      const saved = dayValues[field];
      const savedShown =
        saved === undefined
          ? null
          : bodyScanFromStored(field, saved, massUnit, energyUnit);
      const alreadySaved =
        saved !== undefined &&
        stored !== null &&
        isSameStoredValue(saved, stored);

      let blocked: BodyScanBlock | null = null;
      if (target.kind === 'custom' && match.kind === 'unusable') {
        blocked = 'category_unit';
      } else if (stored === null) blocked = 'not_a_number';
      else if (!isPlausibleBodyScanValue(field, stored)) {
        blocked = 'out_of_range';
      }

      // Replacing a saved value is only ever the person's own choice.
      const wanted =
        savedShown === null
          ? (choices[field] ?? !OPTIONAL_FIELDS.has(field)) ||
            (choices[field] === undefined && match.kind === 'existing')
          : (replaceChoices[field] ?? false);
      let included = blocked === null && !alreadySaved && wanted;
      if (included && destination) {
        // For a new one, the stored name is what two values would collide on.
        const key =
          destination.categoryId ??
          bodyScanNewCategory(field, picked).name.toLowerCase();
        if (taken.has(key)) {
          blocked = 'same_destination';
          included = false;
        }
        taken.add(key);
      }

      let warning: BodyScanWarning | null = null;
      if (field === 'body_fat_mass' && fatMismatch) warning = 'fat_mismatch';
      else if (
        field !== 'weight' &&
        isBodyScanMass(field) &&
        printed !== null &&
        weight !== null &&
        printed >= weight
      ) {
        warning = 'above_weight';
      }

      return {
        field,
        target,
        isNew: target.kind === 'custom' && match.kind === 'new',
        destination,
        ...(picked && { picked }),
        text: textOf(field),
        stored,
        existing: alreadySaved ? null : savedShown,
        alreadySaved,
        blocked,
        warning,
        included,
      };
    }
  );
}

/** Body fat % that a fat mass and a weight of one unit come to. */
export const bodyFatFromMasses = (
  fatMass: number | null,
  weight: number | null
): number | null =>
  fatMass !== null && weight !== null ? (fatMass / weight) * 100 : null;

export const bodyScanImportBody = (
  rows: readonly BodyScanRow[],
  entryDate: string
): ImportBodyCompositionBody => ({
  entry_date: entryDate,
  items: rows.flatMap((row) =>
    row.included && row.stored !== null
      ? [
          {
            field: row.field,
            value: row.stored,
            replace: row.existing !== null,
            ...(row.picked && { destination: row.picked }),
          },
        ]
      : []
  ),
});

/**
 * What a day already holds, by scanned field and in stored units. A synced
 * custom value sits beside a typed one, so only the person's own count there.
 */
export function bodyScanDayValues(
  checkIn: Partial<
    Record<'weight' | 'body_fat_percentage' | 'bmr', number | string | null>
  > | null,
  customEntries: readonly {
    category_id: string;
    value: unknown;
    source?: string | null;
  }[],
  categories: readonly BodyScanCategory[],
  destinations: Partial<Record<BodyScanField, BodyScanDestination>> = {}
): Partial<Record<BodyScanField, number>> {
  const result: Partial<Record<BodyScanField, number>> = {};
  for (const field of BODY_SCAN_FIELDS) {
    const target = BODY_SCAN_TARGETS[field];
    let raw: unknown;
    if (target.kind === 'check_in') raw = checkIn?.[target.column];
    else {
      const match = matchBodyScanCategory(
        field,
        categories,
        destinations[field]
      );
      if (match.kind !== 'existing') continue;
      raw = customEntries.find(
        (e) => e.category_id === match.category.id && e.source === 'manual'
      )?.value;
    }
    if (raw === null || raw === undefined || raw === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) result[field] = value;
  }
  return result;
}
