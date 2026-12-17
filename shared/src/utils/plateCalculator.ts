/**
 * Plate calculator: which plates go on each side of a bar for a target weight,
 * given what a person owns.
 *
 * Greedy loading is wrong once plate counts are limited or odd plates exist
 * (with one 20 and two 15s, 30 per side is 15 + 15, not 20 + the rest), so the
 * loadable per-side weights are found with a bounded knapsack over the
 * denominations. The result names the exact loadable set: either the target
 * is loadable, or the nearest loadable weights below and above it are given.
 * Nothing is rounded to make a target fit.
 */

import {
  normalizeEquipment,
  type CanonicalEquipment,
} from '../constants/exerciseTaxonomy.ts';

const KG_PER_LB = 0.45359237;

export type PlateUnit = 'kg' | 'lbs';

/** The values `user_preferences.default_weight_unit` may hold. */
export const WEIGHT_PREFERENCE_UNITS = ['kg', 'lbs', 'st_lbs'] as const;

/**
 * The workout weight unit for a stored weight-unit preference. A missing value
 * or `kg` is kg; `lbs`, `st_lbs` and anything unexpected (such as `lb`) show
 * as lbs. Every workout screen reads the preference through this, so the same
 * set shows the same number everywhere and an odd value never reaches code
 * that only knows kg and lbs.
 */
export function workoutWeightUnit(unit: string | null | undefined): PlateUnit {
  return unit == null || unit === 'kg' ? 'kg' : 'lbs';
}

/** Plate and bar weights keep at most three decimals (1/8 lb is 0.125). */
export const PLATE_WEIGHT_DECIMALS = 3;
export const PLATE_WEIGHT_MIN = 0.01;
export const PLATE_WEIGHT_MAX = 100;
export const BAR_WEIGHT_MAX = 100;
export const PLATE_PAIRS_MAX = 20;
export const PLATE_DENOMINATIONS_MAX = 20;
export const BARS_MAX = 10;

export const BAR_KINDS = ['barbell', 'womens', 'ez', 'trap', 'other'] as const;
export type BarKind = (typeof BAR_KINDS)[number];

/** A kind of plate and how many pairs (one per side) the person owns. */
export interface PlateDenomination {
  weight: number;
  pairs: number;
}

export interface PlateBar {
  id: string;
  /** Typed by the person; apps show a translated label for `kind` when blank. */
  name: string | null;
  kind: BarKind;
  weight: number;
}

export interface PlatePreset {
  unit: PlateUnit;
  plates: PlateDenomination[];
  bars: Omit<PlateBar, 'id'>[];
  /** Weight of one collar (the clips on each end). */
  collarWeight: number;
}

/** Pairs a fresh preset starts with: enough for a normal session. */
const PRESET_PAIRS = 2;

export const PLATE_PRESETS: Record<PlateUnit, PlatePreset> = {
  kg: {
    unit: 'kg',
    plates: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5].map((weight) => ({
      weight,
      pairs: PRESET_PAIRS,
    })),
    bars: [
      { name: null, kind: 'barbell', weight: 20 },
      { name: null, kind: 'womens', weight: 15 },
      { name: null, kind: 'ez', weight: 7.5 },
      { name: null, kind: 'trap', weight: 25 },
    ],
    collarWeight: 2.5,
  },
  lbs: {
    unit: 'lbs',
    plates: [45, 35, 25, 10, 5, 2.5, 1.25].map((weight) => ({
      weight,
      pairs: PRESET_PAIRS,
    })),
    bars: [
      { name: null, kind: 'barbell', weight: 45 },
      { name: null, kind: 'womens', weight: 35 },
      { name: null, kind: 'ez', weight: 20 },
      { name: null, kind: 'trap', weight: 55 },
    ],
    collarWeight: 5,
  },
};

export function convertPlateWeight(
  value: number,
  from: PlateUnit,
  to: PlateUnit
): number {
  if (from === to) return value;
  return from === 'kg' ? value / KG_PER_LB : value * KG_PER_LB;
}

/** A weight typed or stored with at most `PLATE_WEIGHT_DECIMALS` decimals. */
export function isValidPlateWeight(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10 ** PLATE_WEIGHT_DECIMALS;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** One kind of plate on one side of the bar (or one horn of a machine). */
export interface PlateCount {
  weight: number;
  count: number;
}

/** A way to load the bar, in the inventory's unit. */
export interface PlateLoad {
  /** Plates on each side, heaviest first. */
  plates: PlateCount[];
  perSideWeight: number;
  /** Bar, the collars (when counted) and plates on every side. */
  totalWeight: number;
  /** Plates on one side. */
  plateCountPerSide: number;
}

export interface PlateCalcInput {
  /** The weight asked for, in `targetUnit`. */
  targetWeight: number;
  targetUnit: PlateUnit;
  /** Unit the bar, plates and collars are measured in. */
  inventoryUnit: PlateUnit;
  barWeight: number;
  plates: readonly PlateDenomination[];
  /** Weight of one collar; 0 or omitted when collars are not used. */
  collarWeight?: number;
  /**
   * Sides plates go on: 2 for a bar (the default), or a plate-loaded
   * machine's weight horns. Plates are split evenly over them, so each side
   * can use the plates owned divided by this, rounded down.
   */
  loadingPoints?: number;
}

/** Most weight horns a plate-loaded machine can have. */
export const LOADING_POINTS_MAX = 8;

export type PlateCalcStatus = 'exact' | 'inexact' | 'invalid' | 'too_large';

export interface PlateCalcResult {
  status: PlateCalcStatus;
  /** Unit of every weight in this result. */
  unit: PlateUnit;
  /** The target converted to `unit`, unrounded. */
  target: number;
  barWeight: number;
  /** Every collar together. */
  collarsWeight: number;
  /** Sides the plates are split over (2 for a bar). */
  loadingPoints: number;
  /** The target load when it can be built exactly. */
  load: PlateLoad | null;
  /** Heaviest loadable weight under the target when it is not loadable. */
  below: PlateLoad | null;
  /** Lightest loadable weight over the target when it is not loadable. */
  above: PlateLoad | null;
  /** target - nearest loadable below; null when exact or nothing is below. */
  shortBy: number | null;
  /** nearest loadable above - target; null when exact or nothing is above. */
  overBy: number | null;
}

/** Work cap: slots x denominations. Past it the search is refused, not cut short. */
const MAX_SEARCH_CELLS = 40_000_000;
const NOT_REACHABLE = 0xffff;
const SCALE = 10 ** PLATE_WEIGHT_DECIMALS;

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y) [x, y] = [y, x % y];
  return x;
}

function toUnits(value: number): number {
  return Math.round(value * SCALE);
}

/** Merge denominations of the same weight; drop empty or invalid ones. */
export function normalizePlates(
  plates: readonly PlateDenomination[]
): PlateDenomination[] {
  const merged = new Map<number, number>();
  for (const { weight, pairs } of plates) {
    if (!isValidPlateWeight(weight) || weight <= 0) continue;
    if (!Number.isInteger(pairs) || pairs <= 0) continue;
    const key = toUnits(weight);
    merged.set(key, (merged.get(key) ?? 0) + pairs);
  }
  return [...merged.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([key, pairs]) => ({ weight: key / SCALE, pairs }));
}

/**
 * Every per-side weight that the plates can make, found with a bounded
 * knapsack over the denominations. A weight is made with the fewest plates;
 * among those, the heaviest plates are used first.
 */
class PlateSearch {
  readonly step: number;
  readonly cells: number;
  private readonly kinds: { units: number; pairs: number }[];
  /** `fewest[i][sum]`: fewest plates making `sum` from denominations i.. */
  private readonly fewest: Uint16Array[];

  constructor(plates: readonly PlateDenomination[], cap: number, step: number) {
    this.step = step;
    // Heaviest first, as normalizePlates returns them.
    this.kinds = plates.map((p) => ({
      units: toUnits(p.weight) / step,
      pairs: p.pairs,
    }));
    this.cells = Math.floor(cap / step) + 1;
    const last = new Uint16Array(this.cells).fill(NOT_REACHABLE);
    last[0] = 0;
    this.fewest = new Array<Uint16Array>(this.kinds.length + 1);
    this.fewest[this.kinds.length] = last;
    for (let i = this.kinds.length - 1; i >= 0; i--) {
      const kind = this.kinds[i]!;
      const lighter = this.fewest[i + 1]!;
      const here = new Uint16Array(this.cells).fill(NOT_REACHABLE);
      for (let sum = 0; sum < this.cells; sum++) {
        for (let k = 0; k <= kind.pairs; k++) {
          const from = sum - k * kind.units;
          if (from < 0) break;
          const rest = lighter[from]!;
          if (rest !== NOT_REACHABLE && rest + k < here[sum]!) {
            here[sum] = rest + k;
          }
        }
      }
      this.fewest[i] = here;
    }
  }

  reachable(cell: number): boolean {
    return (
      cell >= 0 && cell < this.cells && this.fewest[0]![cell] !== NOT_REACHABLE
    );
  }

  /** Largest reachable cell at or under `cell`, or -1. */
  floor(cell: number): number {
    for (let c = Math.min(cell, this.cells - 1); c >= 0; c--) {
      if (this.reachable(c)) return c;
    }
    return -1;
  }

  /** Smallest reachable cell at or over `cell`, or -1. */
  ceil(cell: number): number {
    for (let c = Math.max(cell, 0); c < this.cells; c++) {
      if (this.reachable(c)) return c;
    }
    return -1;
  }

  /** The plates making a reachable cell: fewest, then heaviest first. */
  plates(cell: number): PlateCount[] {
    const out: PlateCount[] = [];
    let rest = cell;
    for (let i = 0; i < this.kinds.length; i++) {
      const kind = this.kinds[i]!;
      const need = this.fewest[i]![rest]!;
      const lighter = this.fewest[i + 1]!;
      for (
        let k = Math.min(kind.pairs, Math.floor(rest / kind.units));
        k >= 0;
        k--
      ) {
        const after = lighter[rest - k * kind.units]!;
        if (after !== NOT_REACHABLE && after + k === need) {
          if (k > 0) {
            out.push({ weight: (kind.units * this.step) / SCALE, count: k });
          }
          rest -= k * kind.units;
          break;
        }
      }
    }
    return out;
  }
}

function buildLoad(
  plates: PlateCount[],
  cell: number,
  step: number,
  fixedUnits: number,
  points: number
): PlateLoad {
  const perSideUnits = cell * step;
  return {
    plates,
    perSideWeight: perSideUnits / SCALE,
    totalWeight: (fixedUnits + points * perSideUnits) / SCALE,
    plateCountPerSide: plates.reduce((n, p) => n + p.count, 0),
  };
}

function emptyResult(
  input: PlateCalcInput,
  target: number,
  collarsWeight: number,
  status: PlateCalcStatus = 'invalid'
): PlateCalcResult {
  return {
    status,
    unit: input.inventoryUnit,
    target,
    barWeight: input.barWeight,
    collarsWeight,
    loadingPoints: input.loadingPoints ?? 2,
    load: null,
    below: null,
    above: null,
    shortBy: null,
    overBy: null,
  };
}

/** Largest float error, in thousandths of a unit, still treated as exact. */
const EXACT_NOISE = 1e-9;

/**
 * Plates per side for `targetWeight` on a bar, or per horn on a plate-loaded
 * machine (`loadingPoints`). All result weights are in the
 * inventory's unit; the target is converted exactly (never rounded) when the
 * units differ. When the target cannot be loaded, `below` and `above` are the
 * nearest loadable totals and `shortBy`/`overBy` how far each is from it.
 */
export function calculatePlateLoad(input: PlateCalcInput): PlateCalcResult {
  const target = convertPlateWeight(
    input.targetWeight,
    input.targetUnit,
    input.inventoryUnit
  );
  const collar = input.collarWeight ?? 0;
  const points = input.loadingPoints ?? 2;
  const collarsWeight = collar * points;
  if (
    !Number.isInteger(points) ||
    points < 1 ||
    points > LOADING_POINTS_MAX ||
    !Number.isFinite(target) ||
    target <= 0 ||
    !isValidPlateWeight(input.barWeight) ||
    input.barWeight < 0 ||
    !isValidPlateWeight(collar) ||
    collar < 0
  ) {
    return emptyResult(input, target, collarsWeight);
  }

  // The plates one side may use: the pairs owned are two plates each, shared
  // evenly over the sides (a bar's two sides get one plate of each pair).
  const plates = normalizePlates(
    normalizePlates(input.plates).map((p) => ({
      weight: p.weight,
      pairs: Math.floor((p.pairs * 2) / points),
    }))
  );
  const fixedUnits = toUnits(input.barWeight) + points * toUnits(collar);
  // Per-side target in integer units; may be fractional or negative.
  const sideUnits = (target * SCALE - fixedUnits) / points;

  const step = plates.reduce((g, p) => gcd(g, toUnits(p.weight)), 0) || 1;
  const maxSide = plates.reduce((n, p) => n + toUnits(p.weight) * p.pairs, 0);
  const heaviest = plates.length > 0 ? toUnits(plates[0]!.weight) : 0;
  // The lightest loadable weight over the target is under target + heaviest
  // plate: dropping a plate from it would otherwise give a closer one.
  const cap = Math.min(maxSide, Math.max(0, Math.ceil(sideUnits)) + heaviest);
  if ((cap / step + 1) * Math.max(plates.length, 1) > MAX_SEARCH_CELLS) {
    return emptyResult(input, target, collarsWeight, 'too_large');
  }

  const search = new PlateSearch(plates, cap, step);
  const load = (cell: number): PlateLoad =>
    buildLoad(search.plates(cell), cell, step, fixedUnits, points);

  const nearInt = Math.round(sideUnits);
  // Only floating-point noise from a unit conversion (about 1e-11 here) may
  // pass as whole; a target a hair under the loadable weight is not exact.
  const isWhole = Math.abs(sideUnits - nearInt) < EXACT_NOISE;
  if (isWhole && nearInt >= 0 && nearInt % step === 0) {
    const cell = nearInt / step;
    if (search.reachable(cell)) {
      return {
        ...emptyResult(input, target, collarsWeight, 'exact'),
        load: load(cell),
      };
    }
  }

  const belowCell =
    sideUnits < 0 ? -1 : search.floor(Math.floor(sideUnits / step));
  const aboveCell = search.ceil(Math.ceil(sideUnits / step));
  const below = belowCell >= 0 ? load(belowCell) : null;
  const above = aboveCell >= 0 ? load(aboveCell) : null;
  return {
    ...emptyResult(input, target, collarsWeight, 'inexact'),
    below,
    above,
    shortBy: below ? target - below.totalWeight : null,
    overBy: above ? above.totalWeight - target : null,
  };
}

/**
 * The nearest loadable weight strictly above (`up`) or below `input.targetWeight`,
 * in the target's unit, or null past the lightest (the bar) or heaviest the
 * plates make. The target is nudged by half a thousandth, below the search's
 * resolution, so a loadable target steps to its neighbour and any other weight
 * to the nearer loadable one on that side. The watch's `nextLoadable` does the
 * same; keep the two in step.
 */
export function nextLoadableWeight(
  input: PlateCalcInput,
  direction: 'up' | 'down'
): number | null {
  const nudge =
    (direction === 'up' ? 1 : -1) * 0.5 * 10 ** -PLATE_WEIGHT_DECIMALS;
  const result = calculatePlateLoad({
    ...input,
    targetWeight: input.targetWeight + nudge,
  });
  if (result.status !== 'inexact') return null;
  const load = direction === 'up' ? result.above : result.below;
  if (load == null) return null;
  const weight = convertPlateWeight(
    load.totalWeight,
    result.unit,
    input.targetUnit
  );
  return Number(weight.toFixed(PLATE_WEIGHT_DECIMALS));
}

const EZ_BAR = /\be-?z[ -]?(curl )?bar\b|\bsz[ -]?bar\b/;
const TRAP_BAR = /\b(trap|hex) bar\b/;

type EquipmentTags = readonly string[] | string | null | undefined;
/** The part of a bar that equipment tags are matched against. */
type NamedBar = { name?: string | null };

function equipmentItems(equipment: EquipmentTags): readonly string[] {
  if (equipment == null) return [];
  return typeof equipment === 'string' ? [equipment] : equipment;
}

/**
 * How a bar's name and an exercise's equipment tag are compared: ignoring
 * case, surrounding spaces and repeated spaces.
 */
export function barNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The bar an exercise names in its equipment: the first bar, in the person's
 * order, whose typed name equals one of the tags. Bars without a typed name
 * never match (the built-in kinds are found by `suggestBar`'s rules), and
 * neither does one saved earlier under a built-in name ("Barbell"), so a
 * generic tag stays generic.
 */
export function barNamedInEquipment<T extends NamedBar>(
  equipment: EquipmentTags,
  bars: readonly T[] | null | undefined
): T | null {
  if (!bars || bars.length === 0) return null;
  const tags = new Set(equipmentItems(equipment).map(barNameKey));
  tags.delete('');
  if (tags.size === 0) return null;
  return (
    bars.find(
      (bar) =>
        bar.name != null &&
        tags.has(barNameKey(bar.name)) &&
        !isBuiltInEquipmentName(bar.name)
    ) ?? null
  );
}

/**
 * Whether an exercise's equipment list is loaded with plates on a bar: it
 * mentions a barbell, EZ bar or trap bar, or names one of the person's `bars`.
 */
export function usesBarbell(
  equipment: EquipmentTags,
  bars?: readonly NamedBar[] | null
): boolean {
  const list = equipmentItems(equipment);
  const generic = list.some((item) => {
    const name = barNameKey(item);
    return name.includes('barbell') || EZ_BAR.test(name) || TRAP_BAR.test(name);
  });
  return generic || barNamedInEquipment(list, bars) != null;
}

/**
 * The bar an exercise most likely uses: a bar the equipment names, then a
 * trap bar or EZ bar when the equipment says so, otherwise the standard
 * barbell, else the first bar.
 */
export function suggestBar<T extends { kind: BarKind; name?: string | null }>(
  equipment: EquipmentTags,
  bars: readonly T[]
): T | null {
  if (bars.length === 0) return null;
  const named = barNamedInEquipment(equipment, bars);
  if (named) return named;
  const list = equipmentItems(equipment).map(barNameKey);
  const wants: BarKind = list.some((e) => TRAP_BAR.test(e))
    ? 'trap'
    : list.some((e) => EZ_BAR.test(e))
      ? 'ez'
      : 'barbell';
  return (
    bars.find((b) => b.kind === wants) ??
    bars.find((b) => b.kind === 'barbell') ??
    bars[0]!
  );
}

/**
 * The equipment suggestions for an exercise form: the person's named bars
 * first, then `suggestions`, each name once.
 */
export function withBarEquipmentSuggestions(
  suggestions: readonly string[],
  bars: readonly NamedBar[] | null | undefined
): string[] {
  const seen = new Set(suggestions.map(barNameKey));
  const barNames: string[] = [];
  for (const bar of bars ?? []) {
    const name = bar.name?.trim();
    if (!name) continue;
    const key = barNameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    barNames.push(name);
  }
  return [...barNames, ...suggestions];
}

/**
 * A typed equipment tag as it is stored: a bar's name in the bar's own
 * spelling, anything else through `resolve` (the form's usual resolver).
 */
export function resolveBarEquipment(
  input: string,
  bars: readonly NamedBar[] | null | undefined,
  resolve: (input: string) => string
): string {
  const name = barNamedInEquipment(input, bars)?.name?.trim();
  return name || resolve(input);
}

/**
 * The renames a save makes: for each bar (matched by id) whose typed name
 * changed, its old name's key mapped to the new name. A rename is skipped
 * when another bar still carries the old name, since tags with it still
 * point at that bar.
 */
export function barRenames(
  previous: readonly Pick<PlateBar, 'id' | 'name'>[],
  next: readonly Pick<PlateBar, 'id' | 'name'>[]
): Map<string, string> {
  const nextById = new Map(next.map((bar) => [bar.id, bar]));
  const stillNamed = new Set(
    next.flatMap((bar) => (bar.name ? [barNameKey(bar.name)] : []))
  );
  const renames = new Map<string, string>();
  for (const old of previous) {
    const oldName = old.name?.trim();
    const newName = nextById.get(old.id)?.name?.trim();
    if (!oldName || !newName || oldName === newName) continue;
    const oldKey = barNameKey(oldName);
    if (oldKey !== barNameKey(newName) && stillNamed.has(oldKey)) continue;
    // A built-in equipment name ("Barbell") is every exercise's tag, not
    // this bar's: renaming the bar leaves those tags alone.
    if (isBuiltInEquipmentName(oldName)) continue;
    renames.set(oldKey, newName);
  }
  return renames;
}

/**
 * An exercise's equipment tags with renamed bars' old names replaced by the
 * new ones (each tag once), or null when no tag was renamed.
 */
export function renameBarTags(
  tags: readonly string[],
  renames: ReadonlyMap<string, string>
): string[] | null {
  let renamedAny = false;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const renamed = renames.get(barNameKey(tag));
    const value = renamed ?? tag;
    if (renamed != null && renamed !== tag) renamedAny = true;
    // A rename can land on a tag the exercise already has: keep it once.
    const key = barNameKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return renamedAny ? result : null;
}

/** What a person owns, in the shape the calculator and both editors use. */
export interface PlateInventoryConfig {
  unit: PlateUnit;
  bars: PlateBar[];
  plates: PlateDenomination[];
  collarsEnabled: boolean;
  /** Weight of one collar. */
  collarWeight: number;
}

/** The bar kinds the standard set has a bar of. */
const PRESET_BAR_KINDS: readonly BarKind[] = [
  'barbell',
  'womens',
  'ez',
  'trap',
];

/** The fixed id of the standard set's bar of `kind` (`preset-barbell`). */
export function presetBarId(kind: BarKind): string {
  return `preset-${kind}`;
}

/**
 * Whether a bar takes a `preset-` id that is not its own: those ids belong to
 * the standard set's bars, each to the bar of its kind, so no other bar may
 * be created with one.
 */
export function misusesPresetBarId(bar: {
  id: string;
  kind: BarKind;
}): boolean {
  if (!bar.id.startsWith('preset-')) return false;
  return (
    !PRESET_BAR_KINDS.includes(bar.kind) || bar.id !== presetBarId(bar.kind)
  );
}

/**
 * A whole name that is a generic bar spelling the bar rules read (`EZ_BAR`,
 * `TRAP_BAR`), such as "Trap bar", "Hex bar" or "E-Z bar".
 */
const GENERIC_BAR_NAME =
  /^(?:(?:trap|hex) bar|e-?z[ -]?(?:curl )?bar|sz[ -]?bar)$/;

/**
 * Whether a name is built-in equipment (or one of its spellings, such as
 * "EZ bar" or "Smith machine") or a generic bar spelling ("Trap bar").
 * Exercises use those as generic tags, so no bar or plate-loaded machine may
 * take one as its name, and a rename never rewrites them.
 */
export function isBuiltInEquipmentName(name: string): boolean {
  return (
    normalizeEquipment(name) != null || GENERIC_BAR_NAME.test(barNameKey(name))
  );
}

/** A starting inventory from the standard kg or lb preset. */
export function presetInventory(unit: PlateUnit): PlateInventoryConfig {
  // The unit can come straight from a stored preference; never index the
  // presets with a value they don't have.
  const safeUnit = workoutWeightUnit(unit);
  const preset = PLATE_PRESETS[safeUnit];
  return {
    unit: safeUnit,
    bars: preset.bars.map((bar) => ({ ...bar, id: presetBarId(bar.kind) })),
    plates: preset.plates.map((plate) => ({ ...plate })),
    collarsEnabled: false,
    collarWeight: preset.collarWeight,
  };
}

/** The calculator input for loading `bar` from `inventory`. */
export function plateCalcInputFor(
  inventory: PlateInventoryConfig,
  bar: Pick<PlateBar, 'weight'>,
  targetWeight: number,
  targetUnit: PlateUnit
): PlateCalcInput {
  return {
    targetWeight,
    targetUnit,
    inventoryUnit: inventory.unit,
    barWeight: bar.weight,
    plates: inventory.plates,
    collarWeight: inventory.collarsEnabled ? inventory.collarWeight : 0,
  };
}

/** The shape the API returns and accepts for a saved inventory. */
export interface StoredPlateInventory {
  weight_unit: PlateUnit;
  bars: PlateBar[];
  plates: PlateDenomination[];
  collars_enabled: boolean;
  collar_weight: number;
}

/** A saved inventory as a config, or the preset for `fallbackUnit` when none is saved. */
export function inventoryConfigFrom(
  stored: StoredPlateInventory | null | undefined,
  fallbackUnit: PlateUnit
): PlateInventoryConfig {
  if (!stored) return presetInventory(fallbackUnit);
  return {
    unit: stored.weight_unit,
    bars: stored.bars,
    plates: stored.plates,
    collarsEnabled: stored.collars_enabled,
    collarWeight: stored.collar_weight,
  };
}

/** The body for saving a config. */
export function inventoryConfigToBody(
  config: PlateInventoryConfig
): StoredPlateInventory {
  return {
    weight_unit: config.unit,
    bars: config.bars,
    plates: config.plates,
    collars_enabled: config.collarsEnabled,
    collar_weight: config.collarWeight,
  };
}

/** The fields of a gym machine the plate calculator reads. */
export interface PlateLoadedMachineFields {
  name: string;
  plate_loaded?: boolean | null;
  /** Starting resistance (sled or carriage), in kg; null or 0 for none. */
  base_weight_kg?: number | null;
  /** Weight horns the plates are loaded on. */
  weight_horns?: number | null;
}

/**
 * The plate-loaded machine an exercise uses: the machine it is linked to (a
 * workout preset's machine) when that one is plate loaded, else the first of
 * `machines` that is plate loaded and named in the equipment tags. Null when
 * neither, so the bar rules apply.
 */
export function plateMachineFor<T extends PlateLoadedMachineFields>(
  equipment: EquipmentTags,
  linked: T | null | undefined,
  machines?: readonly T[] | null
): T | null {
  if (linked?.plate_loaded) return linked;
  const loaded = (machines ?? []).filter((machine) => machine.plate_loaded);
  return barNamedInEquipment(equipment, loaded);
}

/**
 * Whether an exercise gets the plate calculator: it uses a plate-loaded
 * machine (`plateMachineFor`) or is loaded on a bar (`usesBarbell`).
 */
export function usesPlates(
  equipment: EquipmentTags,
  linked: PlateLoadedMachineFields | null | undefined,
  machines?: readonly PlateLoadedMachineFields[] | null,
  bars?: readonly NamedBar[] | null
): boolean {
  return (
    plateMachineFor(equipment, linked, machines) != null ||
    usesBarbell(equipment, bars)
  );
}

/**
 * A machine's starting resistance in the inventory's unit. Stored in kg to
 * three decimals, so pounds are rounded to two decimals to give back what was
 * typed (150 lb is stored as 68.039 kg).
 */
export function machineBaseWeightIn(
  baseWeightKg: number | null | undefined,
  unit: PlateUnit
): number {
  const kg = baseWeightKg != null && baseWeightKg > 0 ? baseWeightKg : 0;
  return unit === 'kg'
    ? Number(kg.toFixed(PLATE_WEIGHT_DECIMALS))
    : Number((kg / KG_PER_LB).toFixed(2));
}

/**
 * The calculator input for loading a plate-loaded machine from `inventory`:
 * the logged total less the starting resistance, split evenly over the
 * weight horns. Collars are not counted on machines.
 */
export function plateCalcInputForMachine(
  inventory: PlateInventoryConfig,
  machine: PlateLoadedMachineFields,
  targetWeight: number,
  targetUnit: PlateUnit
): PlateCalcInput {
  return {
    targetWeight,
    targetUnit,
    inventoryUnit: inventory.unit,
    barWeight: machineBaseWeightIn(machine.base_weight_kg, inventory.unit),
    plates: inventory.plates,
    collarWeight: 0,
    loadingPoints: machine.weight_horns ?? 2,
  };
}

/**
 * The first of `names` that one of `others` also uses (ignoring case and
 * repeated spaces), or null. A named bar and a plate-loaded machine may not
 * share a name: an exercise tagged with it would load the machine but count
 * as a barbell, and renaming either would retag exercises meant for the other.
 */
export function equipmentNameClash(
  names: readonly (string | null | undefined)[],
  others: readonly (string | null | undefined)[]
): string | null {
  const taken = new Set(
    others.flatMap((name) => (name?.trim() ? [barNameKey(name)] : []))
  );
  if (taken.size === 0) return null;
  for (const name of names) {
    const trimmed = name?.trim();
    if (trimmed && taken.has(barNameKey(trimmed))) return trimmed;
  }
  return null;
}

/**
 * The tag rename a machine rename makes, or null: only a plate-loaded
 * machine's name is offered as a tag, a built-in equipment name stays every
 * exercise's own, and a name another plate-loaded machine still has keeps
 * pointing at that machine.
 */
export function machineRename(
  oldName: string,
  newName: string,
  machine: PlateLoadedMachineFields,
  otherMachines: readonly PlateLoadedMachineFields[]
): Map<string, string> | null {
  const before = oldName.trim();
  const after = newName.trim();
  if (!machine.plate_loaded || !before || !after || before === after) {
    return null;
  }
  if (isBuiltInEquipmentName(before)) return null;
  const oldKey = barNameKey(before);
  if (
    oldKey !== barNameKey(after) &&
    otherMachines.some(
      (other) => other.plate_loaded && barNameKey(other.name) === oldKey
    )
  ) {
    return null;
  }
  return new Map([[oldKey, after]]);
}

/** The built-in equipment a bar of each kind counts as. */
const BAR_KIND_EQUIPMENT: Record<BarKind, CanonicalEquipment> = {
  barbell: 'barbell',
  womens: 'barbell',
  ez: 'e-z curl bar',
  trap: 'barbell',
  other: 'barbell',
};

/** A name of the person's own and the built-in equipment it counts as. */
export interface EquipmentAlias {
  /** The name as the person typed it (how exercises store the tag). */
  name: string;
  equipment: CanonicalEquipment;
}

/**
 * The person's own equipment names, by `barNameKey`: each named bar counts as
 * its kind's built-in equipment (an EZ bar as E-Z curl bar, any other as
 * barbell) and each plate-loaded machine as machine. Exercise matching uses
 * it so a tag like "Safety squat bar" needs no extra Barbell tag. A name
 * that is built-in equipment already is left out.
 */
export function equipmentAliasesFor(
  bars: readonly { name?: string | null; kind: BarKind }[] | null | undefined,
  machines: readonly PlateLoadedMachineFields[] | null | undefined
): Map<string, EquipmentAlias> {
  const aliases = new Map<string, EquipmentAlias>();
  const add = (
    rawName: string | null | undefined,
    equipment: CanonicalEquipment
  ) => {
    const name = rawName?.trim();
    if (!name || isBuiltInEquipmentName(name)) return;
    const key = barNameKey(name);
    if (!aliases.has(key)) aliases.set(key, { name, equipment });
  };
  for (const bar of bars ?? []) add(bar.name, BAR_KIND_EQUIPMENT[bar.kind]);
  for (const machine of machines ?? []) {
    if (machine.plate_loaded) add(machine.name, 'machine');
  }
  return aliases;
}

/** Equipment tags with the person's own names replaced by what they count as. */
export function withEquipmentAliases(
  tags: readonly (string | null | undefined)[] | null | undefined,
  aliases: ReadonlyMap<string, EquipmentAlias> | null | undefined
): (string | null | undefined)[] {
  if (!tags) return [];
  if (!aliases || aliases.size === 0) return [...tags];
  return tags.map((tag) =>
    tag == null ? tag : (aliases.get(barNameKey(tag))?.equipment ?? tag)
  );
}

/**
 * The person's own equipment names that count as one of `equipment` (an
 * equipment filter's values), as stored in exercise tags, so filtering by
 * Barbell also finds an exercise tagged only "Safety squat bar".
 */
export function aliasNamesFor(
  equipment: readonly string[],
  aliases: ReadonlyMap<string, EquipmentAlias> | null | undefined
): string[] {
  if (!aliases || aliases.size === 0 || equipment.length === 0) return [];
  const wanted = new Set(
    equipment.flatMap((value) => {
      const canonical = normalizeEquipment(value);
      return canonical ? [canonical] : [];
    })
  );
  return [...aliases.values()]
    .filter((alias) => wanted.has(alias.equipment))
    .map((alias) => alias.name);
}
