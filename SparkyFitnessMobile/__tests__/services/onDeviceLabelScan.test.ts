import type {
  OnDeviceAvailabilityStatus,
  OnDeviceDownloadProgressEvent,
  OnDeviceLabelExtraction,
} from '../../modules/on-device-nutrition';

type ProgressListener = (event: OnDeviceDownloadProgressEvent) => void;
let progressListeners: ProgressListener[] = [];

jest.mock('../../modules/on-device-nutrition', () => ({
  __esModule: true,
  default: {
    isAvailable: jest.fn(),
    scanLabel: jest.fn(),
    getAvailabilityStatus: undefined,
    downloadModel: undefined,
    addListener: undefined,
  },
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

import mockModuleImport from '../../modules/on-device-nutrition';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import {
  __resetOnDeviceLabelScanStateForTests,
  checkOnDeviceLabelScanStatus,
  downloadOnDeviceLabelScanModel,
  getOnDeviceLabelScanSnapshot,
  isGroundedInLabelText,
  isOnDeviceLabelScanAvailable,
  isPlausibleLabel,
  scanLabelOnDevice,
  subscribeOnDeviceLabelScanStatus,
  toLabelScanResult,
} from '../../src/services/onDeviceLabelScan';

const mockModule = mockModuleImport as unknown as {
  isAvailable: jest.Mock<boolean, []>;
  getAvailabilityStatus?: jest.Mock<Promise<OnDeviceAvailabilityStatus>, []>;
  downloadModel?: jest.Mock<Promise<'available' | 'unavailable'>, []>;
  addListener?: jest.Mock<{ remove: jest.Mock }, [string, ProgressListener]>;
  scanLabel: jest.Mock<Promise<OnDeviceLabelExtraction>, [string]>;
};

const label = (over: Partial<OnDeviceLabelExtraction> = {}) =>
  ({
    name: 'Granola',
    brand: 'Acme',
    serving_size: 40,
    serving_unit: 'g',
    calories: 180,
    protein: 4,
    carbs: 26,
    fat: 7,
    fiber: null,
    saturated_fat: null,
    trans_fat: null,
    sodium: null,
    sugars: null,
    cholesterol: null,
    potassium: null,
    calcium: null,
    iron: null,
    values_are_per_100: false,
    ...over,
  }) as OnDeviceLabelExtraction;

describe('onDeviceLabelScan', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetOnDeviceLabelScanStateForTests();
    progressListeners = [];
    mockModule.isAvailable.mockReturnValue(true);
    mockModule.getAvailabilityStatus = undefined;
    mockModule.downloadModel = undefined;
    mockModule.addListener = undefined;
    useAppPreferencesStore.setState({ onDeviceLabelScanEnabled: true });
  });

  it('accepts a coherent label', () => {
    expect(isPlausibleLabel(label())).toBe(true);
  });

  it.each([
    ['missing calories', { calories: null }],
    ['sugars above carbs', { sugars: 40 }],
    ['saturated fat above fat', { saturated_fat: 20 }],
    ['negative value', { protein: -1 }],
    ['energy far from macros', { calories: 900 }],
  ])('rejects %s', (_name, over) => {
    expect(isPlausibleLabel(label(over))).toBe(false);
  });

  it('accepts values printed in the label text', () => {
    const r = label({
      ocr_text:
        'Serving size 40g\nCalories 180\nProtein 4g\nTotal Carbohydrate 26,0g\nFat 7g',
    });
    expect(isGroundedInLabelText(r)).toBe(true);
  });

  it('reads a comma between groups of three as a thousands separator', () => {
    const r = label({
      calories: 1000,
      protein: 4,
      carbs: 26,
      fat: 7,
      ocr_text:
        'Serving size 40g\nEnergy 1,000 kcal\nProtein 4g\nCarbs 26g\nFat 7g',
    });
    expect(isGroundedInLabelText(r)).toBe(true);
    // The same text must not also read as 1.
    expect(isGroundedInLabelText({ ...r, calories: 1 } as typeof r)).toBe(
      false
    );
  });

  it('still reads a decimal comma', () => {
    const r = label({
      calories: 180,
      protein: 4.5,
      carbs: 26,
      fat: 0.5,
      ocr_text:
        'Serving size 40g\nCalories 180\nProtein 4,5g\nCarbs 26g\nFat 0,500g',
    });
    expect(isGroundedInLabelText(r)).toBe(true);
  });

  it('rejects a mix of the per-serving and per-100 columns', () => {
    const ocr = [
      'Serving size 40g',
      'Per serving Per 100g',
      'Calories 100 400',
      'Protein 2.5g 10g',
      'Carbohydrate 15g 60g',
      'Fat 3.75g 15g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          calories: 100,
          protein: 10,
          carbs: 15,
          fat: 3.75,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(false);
  });

  it('accepts every macro from the column the model selected', () => {
    const ocr = [
      'Serving size 40g',
      'Per serving Per 100g',
      'Calories 100 400',
      'Protein 2.5g 10g',
      'Carbohydrate 15g 60g',
      'Fat 3.75g 15g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          calories: 100,
          protein: 2.5,
          carbs: 15,
          fat: 3.75,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: ocr,
        })
      )
    ).toBe(true);
  });

  it('distinguishes per-100g vs abbreviated Per Serv. dual-column headers', () => {
    const ocr = [
      'Serv. size 40g',
      'Per 100g | Per Serv.',
      'Calories 400 160',
      'Protein 10g 4g',
      'Total Carb. 60g 24g',
      'Fat 15g 6g',
    ].join('\n');

    // Per-100g values must be rejected when values_are_per_100 is false.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(false);

    // Per-serving values pass when values_are_per_100 is false.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 160,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(true);

    // Per-100g values pass when values_are_per_100 is true.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: ocr,
        })
      )
    ).toBe(true);
  });

  it('rejects a mix even when the label has no column header', () => {
    const ocr = [
      'Calories 100 400',
      'Protein 2.5g 10g',
      'Carbohydrate 15g 60g',
      'Fat 3.75g 15g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          calories: 100,
          protein: 10,
          carbs: 15,
          fat: 3.75,
          ocr_text: ocr,
        })
      )
    ).toBe(false);
  });

  it('rejects a macro that is not in the label text', () => {
    const r = label({
      ocr_text: 'Calories 180\nProtein 5g\nCarbs 26g\nFat 7g',
    });
    expect(isGroundedInLabelText(r)).toBe(false);
  });

  it('rejects a serving size that is not printed on the label', () => {
    const r = label({
      serving_size: 40,
      ocr_text: 'Calories 180\nProtein 4g\nCarbs 26g\nFat 7g',
    });
    expect(isGroundedInLabelText(r)).toBe(false);
  });

  it('rejects an optional nutrient that is not printed', () => {
    expect(
      isGroundedInLabelText(
        label({
          fiber: 3,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
  });

  it('accepts optional nutrients that are printed', () => {
    expect(
      isGroundedInLabelText(
        label({
          fiber: 3,
          sodium: 90,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nFiber 3g\nSodium 90mg',
        })
      )
    ).toBe(true);
  });

  it('grounds mass nutrients converted across equivalent units while rejecting mismatched units', () => {
    // Sodium 0.5g -> 500 mg, Fiber 500mg -> 0.5 g, Iron 200mcg -> 0.2 mg
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          fiber: 0.5,
          iron: 0.2,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 0.5g 22%\nFiber 500mg\nIron 200mcg',
        })
      )
    ).toBe(true);

    // Sodium 500g is 500,000 mg, not 500 mg.
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 500g',
        })
      )
    ).toBe(false);

    // Headerless dual-column where both columns convert to the same mass keeps all matching column indexes.
    const dualOcr = [
      'Calories 100 90',
      'Protein 400mg 0.4g',
      'Carbohydrate 16g 14.4g',
      'Fat 4g 3.6g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          values_are_per_100: true,
          calories: 90,
          protein: 0.4,
          carbs: 14.4,
          fat: 3.6,
          ocr_text: dualOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          values_are_per_100: true,
          calories: 100,
          protein: 0.4,
          carbs: 14.4,
          fat: 4,
          ocr_text: dualOcr,
        })
      )
    ).toBe(false);
  });

  it('grounds serving_size across compatible mass and volume units and rejects incompatible units', () => {
    // 0.5 kg -> 500 g
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 500,
          serving_unit: 'g',
          ocr_text:
            'Serving size 0.5 kg\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // 0.25 l -> 250 ml
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 250,
          serving_unit: 'ml',
          ocr_text:
            'Serving size 0.25 l\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // 500 ml must NOT ground as 500 g
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 500,
          serving_unit: 'g',
          ocr_text:
            'Serving size 500 ml\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);

    // Non-metric serving units like cup/oz match their own unit and reject mismatched units.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'oz',
          ocr_text:
            'Serving size 2 oz\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'g',
          ocr_text:
            'Serving size 2 oz\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'cup',
          ocr_text:
            'Serving size 2 cups\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'fl oz',
          ocr_text:
            'Serving size 2 fl.oz.\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'cookie',
          ocr_text:
            'Serving size 2 cookies\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'sandwich',
          ocr_text:
            'Serving size 2 sandwiches\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'glass',
          ocr_text:
            'Serving size 2 glasses\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'gummy',
          ocr_text:
            'Serving size 2 gummies\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'g',
          ocr_text:
            'Serving size 2 cookies\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
  });

  it('rejects unrecognized or alias-mismatched unit tokens while keeping prose connectors unitless', () => {
    // "0.5 gm" converts to 500 mg, while "500 gm" is 500,000 mg and must not match 500 mg.
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 0.5 gm',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 500 gm',
        })
      )
    ).toBe(false);

    // Unknown unit token "foo" must be rejected for mass nutrients.
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 500 foo',
        })
      )
    ).toBe(false);

    // Prose connector words ("per serving", "from fat") remain unitless.
    expect(
      isGroundedInLabelText(
        label({
          calories: 180,
          ocr_text:
            'Serving size 40g\nCalories 180 per serving\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // Unicode horizontal whitespace (NBSP / narrow NBSP) is recognized in unit and % checks.
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g 8\u00a0%\nCarbs 26g\nFat 7g\nSodium 0.5\u00a0g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          sodium: 500,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g\nSodium 0.5\u202fg',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          protein: 8,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g 8\u00a0%\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
  });

  it('excludes %DV tokens from nutrient grounding and fails closed on ambiguous calorie slashes', () => {
    // 8% Daily Value must never match protein: 8.
    expect(
      isGroundedInLabelText(
        label({
          protein: 8,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g 8%\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);

    // Standard single-column Calories passes.
    expect(
      isGroundedInLabelText(
        label({
          calories: 180,
          ocr_text:
            'Serving size 40g\nCalories 180 per serving\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // EU Energy with explicit kJ / kcal or kJ / bare-kcal grounds the kcal side and rejects kJ.
    expect(
      isGroundedInLabelText(
        label({
          calories: 200,
          ocr_text:
            'Serving size 40g\nEnergy 840 kJ / 200 kcal\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          calories: 840,
          ocr_text:
            'Serving size 40g\nEnergy 840 kJ / 200 kcal\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          calories: 120,
          ocr_text:
            'Serving size 40g\nEnergy 502 kJ / 120\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          calories: 120,
          ocr_text:
            'Serving size 40g\nEnergy 120 / 502 kJ\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // Dual-column explicit kJ / kcal pairs keep both kcal columns aligned.
    const explicitKjDualOcr = [
      'Serving size 40g',
      'Per 100g | Per serving',
      'Energy 1674 kJ / 400 kcal 1255 kJ / 300 kcal',
      'Protein 10g 4g',
      'Carbohydrate 60g 24g',
      'Fat 15g 6g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: explicitKjDualOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 300,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: explicitKjDualOcr,
        })
      )
    ).toBe(true);

    // Dual-column Energy with one bare column and one kcal column ("Energy 400 300 kcal")
    // preserves column identity.
    const mixedColOcr = [
      'Serving size 40g',
      'Per 100g | Per serving',
      'Energy 400 300 kcal',
      'Protein 10g 4g',
      'Carbohydrate 60g 24g',
      'Fat 15g 6g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: mixedColOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 300,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: mixedColOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 300,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: mixedColOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: mixedColOcr,
        })
      )
    ).toBe(false);

    // Energy with explicit slash-separated kcal columns ("400 kcal / 160 kcal") passes.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 160,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: [
            'Serving size 40g',
            'Per 100g | Per serving',
            'Energy 400 kcal / 160 kcal',
            'Protein 10g 4g',
            'Carbohydrate 60g 24g',
            'Fat 15g 6g',
          ].join('\n'),
        })
      )
    ).toBe(true);

    // Ambiguous slash pairs fail closed:
    // bare / kcal ("502 / 120 kcal" and dual-column "400 / 300 kcal"),
    // bare / bare ("1674 / 400 1255 / 300 kcal").
    expect(
      isGroundedInLabelText(
        label({
          calories: 120,
          ocr_text:
            'Serving size 40g\nEnergy 502 / 120 kcal\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 300,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: [
            'Serving size 40g',
            'Per 100g | Per serving',
            'Energy 400 / 300 kcal',
            'Protein 10g 4g',
            'Carbohydrate 60g 24g',
            'Fat 15g 6g',
          ].join('\n'),
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: [
            'Serving size 40g',
            'Per 100g | Per serving',
            'Energy 1674 / 400 1255 / 300 kcal',
            'Protein 10g 4g',
            'Carbohydrate 60g 24g',
            'Fat 15g 6g',
          ].join('\n'),
        })
      )
    ).toBe(false);
    // Explicit kcal / basis denominators validate against the extraction basis.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: 'Energy 400 kcal / 100 g\nProtein 10g\nCarbs 60g\nFat 15g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: false,
          ocr_text:
            'Serving size 40g\nEnergy 400 kcal / 100 g\nProtein 10g\nCarbs 60g\nFat 15g',
        })
      )
    ).toBe(false);
    const dualSlashBasisOcr = [
      'Serving size 75g',
      'Per 100g | Per serving',
      'Energy 400 kcal / 100g | 300 kcal / 75g',
      'Protein 10g 7.5g',
      'Carbohydrate 60g 45g',
      'Fat 15g 11.25g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: dualSlashBasisOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 7.5,
          carbs: 45,
          fat: 11.25,
          values_are_per_100: false,
          ocr_text: dualSlashBasisOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 7.5,
          carbs: 45,
          fat: 11.25,
          values_are_per_100: false,
          ocr_text: dualSlashBasisOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 200,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 40g\nEnergy 200 kcal / 1 serving\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // Unslashed >2-value calorie row ("1674 400 1255 300 kcal") fails closed instead of accepting 1674.
    const unslashedFourValOcr = [
      'Serving size 40g',
      'Per 100g | Per serving',
      'Energy 1674 400 1255 300 kcal',
      'Protein 10g 4g',
      'Carbohydrate 60g 24g',
      'Fat 15g 6g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 1674,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: unslashedFourValOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: unslashedFourValOcr,
        })
      )
    ).toBe(false);
  });

  it('validates per-denominator basis before excluding it from nutrient grounding while preserving serving size', () => {
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein 10 g per 100 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          calories: 180,
          protein: 100,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein 10 g per 100 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    // Reject per-100 denominator when extraction claims per-serving (even on a dual-column label).
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 10,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: [
            'Per 100g | Per serving',
            'Serving size 75g',
            'Calories 400 300',
            'Protein 10 g per 100 g',
            'Carbs 60g 45g',
            'Fat 13g 9.75g',
          ].join('\n'),
        })
      )
    ).toBe(false);
    // Accept matching per-serving denominator and reject its denominator value as protein.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 180,
          protein: 7.5,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nCalories 180\nProtein 7.5 g per 75 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 180,
          protein: 75,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nCalories 180\nProtein 7.5 g per 75 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    // Match per-100 ml denominator only when extraction serving_unit is volume.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'ml',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein 10 g per 100 ml\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein 10 g per 100 ml\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    // Unitless denominator after "per" fails closed.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein 10 g per 100\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein per serving 10 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 30,
          calories: 180,
          protein: 4,
          carbs: 26,
          fat: 7,
          ocr_text:
            'Serving size per 30 g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);

    // Dual-column row with per-denominators on each column keeps the matching column.
    const dualPerRowOcr = [
      'Serving size 75g',
      'Calories 400 300',
      'Protein 10 g per 100 g 7.5 g per 75 g',
      'Carbs 60g 45g',
      'Fat 13g 9.75g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 7.5,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: dualPerRowOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 10,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: dualPerRowOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text: dualPerRowOcr,
        })
      )
    ).toBe(true);

    // Prefix denominator ("Protein per 100 g 10 g") binds to the following quantity.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text: 'Calories 180\nProtein per 100 g 10 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nCalories 180\nProtein per 100 g 10 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);

    // Prefix denominator after a column separator ("|") binds to the following column, not the previous value.
    const separatedPrefixPerOcr = [
      'Serving size 75g',
      'Calories 400 300',
      'Protein per 100 g 10 g | per 75 g 7.5 g',
      'Carbs 60g 45g',
      'Fat 13g 9.75g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 7.5,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: separatedPrefixPerOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 10,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: separatedPrefixPerOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text: separatedPrefixPerOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 7.5,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text: separatedPrefixPerOcr,
        })
      )
    ).toBe(false);

    // Collapsed kJ/kcal calorie slash pairs retain denominators from either side.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text:
            'Calories 400 kcal / 1674 kJ per 100 g\nProtein 10g\nCarbs 60g\nFat 13g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nCalories 400 kcal / 1674 kJ per 100 g\nProtein 10g\nCarbs 60g\nFat 13g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nCalories per 100 g 1674 kJ / 400 kcal\nProtein 10g\nCarbs 60g\nFat 13g',
        })
      )
    ).toBe(false);

    // "per 1 serving" / "per 1 portion" match a single-serving or metric basis,
    // but reject a multi-serving basis such as serving_size: 2, serving_unit: 'serving'.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 180,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g per 1 serving\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 2,
          serving_unit: 'serving',
          calories: 180,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 2 servings\nCalories 180\nProtein 4g per 1 serving\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 180,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g per 1 portion\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 200,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: false,
          ocr_text:
            'Serving size 40g\nEnergy 200 kcal / 1 portion\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 180,
          protein: 4,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g per 1 serving\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);

    // Dangling trailing "per <quantity>" denominators fail closed.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          sodium: 500,
          values_are_per_100: true,
          ocr_text:
            'Calories 180\nProtein 10g\nCarbs 26g\nFat 7g\nSodium 0.5 g per 100 g per 2 servings',
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 180,
          protein: 10,
          carbs: 26,
          fat: 7,
          values_are_per_100: true,
          ocr_text:
            'Calories 180\nProtein per 100 g 10 g per 75 g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);

    // Consecutive prefix-denominator columns without a pipe keep each denominator bound to its own value.
    const unseparatedPrefixPerOcr = [
      'Serving size 75g',
      'Calories 400 300',
      'Protein per 100 g 10 g per 75 g 7.5 g',
      'Carbs 60g 45g',
      'Fat 13g 9.75g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 7.5,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: unseparatedPrefixPerOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 300,
          protein: 10,
          carbs: 45,
          fat: 9.75,
          values_are_per_100: false,
          ocr_text: unseparatedPrefixPerOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text: unseparatedPrefixPerOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 7.5,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text: unseparatedPrefixPerOcr,
        })
      )
    ).toBe(false);

    // Orphaned prefix denominator before "|" reserves column 0 without attaching to column 1.
    const orphanedPrefixOcr = [
      'Serving size 40g',
      'Per 100g | Per serving',
      'Calories 400 160',
      'Protein per 100 g | per serving 4 g',
      'Carbs 60g 24g',
      'Fat 15g 6g',
    ].join('\n');
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 160,
          protein: 4,
          carbs: 24,
          fat: 6,
          values_are_per_100: false,
          ocr_text: orphanedPrefixOcr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 400,
          protein: 4,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: orphanedPrefixOcr,
        })
      )
    ).toBe(false);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          serving_unit: 'g',
          calories: 400,
          protein: 100,
          carbs: 60,
          fat: 15,
          values_are_per_100: true,
          ocr_text: orphanedPrefixOcr,
        })
      )
    ).toBe(false);

    // Slash pair where the first side carries an attached denominator ("1674 kJ per 100 g / 400 kcal")
    // measures the slash after the denominator and preserves it on the kept kcal value.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: null,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: true,
          ocr_text:
            'Energy 1674 kJ per 100 g / 400 kcal\nProtein 10g\nCarbs 60g\nFat 13g',
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 75,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 60,
          fat: 13,
          values_are_per_100: false,
          ocr_text:
            'Serving size 75g\nEnergy 1674 kJ per 100 g / 400 kcal\nProtein 10g\nCarbs 60g\nFat 13g',
        })
      )
    ).toBe(false);

    // Volume unit aliases such as "milliliters" align between grounding and toLabelScanResult.
    const millilitersLabel = label({
      serving_size: null,
      serving_unit: 'milliliters',
      calories: 180,
      protein: 10,
      carbs: 26,
      fat: 7,
      values_are_per_100: true,
      ocr_text: 'Calories 180\nProtein 10 g per 100 ml\nCarbs 26g\nFat 7g',
    });
    expect(isGroundedInLabelText(millilitersLabel)).toBe(true);
    expect(toLabelScanResult(millilitersLabel).serving_unit).toBe('ml');
  });

  it('enforces dual-column selection for optional nutrients', () => {
    const ocr = [
      'Serving size 40g',
      'Per 100g | Per serving',
      'Calories 400 160',
      'Protein 10g 4g',
      'Carbohydrate 60g 24g',
      'Fat 15g 6g',
      'Sodium 0.5g 0.2g',
    ].join('\n');

    // Per-serving extraction must accept 200 mg (0.2g) and reject 500 mg (0.5g from per-100g column).
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 160,
          protein: 4,
          carbs: 24,
          fat: 6,
          sodium: 200,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(true);
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 40,
          calories: 160,
          protein: 4,
          carbs: 24,
          fat: 6,
          sodium: 500,
          values_are_per_100: false,
          ocr_text: ocr,
        })
      )
    ).toBe(false);
  });

  it('recognizes standard FDA short-form abbreviations such as Potas., Serv. size, Sat. Fat, Cholest., and Total Carb.', () => {
    const fdaOcr = [
      'Nutrition Facts',
      'Serv. size 3/4 cup (170g)',
      'Calories 120',
      'Total Fat 3g 4%',
      'Sat. Fat 2g 10%',
      'Cholest. 15mg 5%',
      'Sodium 60mg 3%',
      'Total Carb. 7g 3%',
      'Dietary Fiber 0g 0%',
      'Total Sugars 6g',
      'Protein 15g 30%',
      'Vit. D 0mcg 0% Calcium 180mg 15%',
      'Iron 0.2mg 0% Potas. 240mg 6%',
    ].join('\n');

    expect(
      isGroundedInLabelText(
        label({
          serving_size: 170,
          calories: 120,
          fat: 3,
          saturated_fat: 2,
          cholesterol: 15,
          sodium: 60,
          carbs: 7,
          fiber: 0,
          sugars: 6,
          protein: 15,
          calcium: 180,
          iron: 0.2,
          potassium: 240,
          ocr_text: fdaOcr,
        })
      )
    ).toBe(true);

    // Ensure Sat. Fat is not mistaken for Total Fat when Total Fat is missing.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 170,
          calories: 120,
          fat: 2,
          saturated_fat: 2,
          carbs: 7,
          protein: 15,
          ocr_text:
            'Serv. size 170g\nCalories 120\nSat. Fat 2g\nTotal Carb. 7g\nProtein 15g',
        })
      )
    ).toBe(false);

    // Ensure Iron does not borrow Potassium's number from the same line.
    expect(
      isGroundedInLabelText(
        label({
          serving_size: 170,
          calories: 120,
          fat: 3,
          carbs: 7,
          protein: 15,
          iron: 240,
          ocr_text: fdaOcr,
        })
      )
    ).toBe(false);
  });

  it('rejects an optional value that only matches another nutrient', () => {
    expect(
      isGroundedInLabelText(
        label({
          fiber: 4,
          ocr_text:
            'Serving size 40g\nCalories 180\nProtein 4g\nCarbs 26g\nFat 7g',
        })
      )
    ).toBe(false);
  });

  it('does not trust values when no text was recognised', () => {
    expect(isGroundedInLabelText(label({ ocr_text: '' }))).toBe(false);
    expect(isGroundedInLabelText(label())).toBe(false);
  });

  it('maps per-100 labels to a 100 g serving', () => {
    const r = toLabelScanResult(
      label({ values_are_per_100: true, serving_size: 40 })
    );
    expect(r.serving_size).toBe(100);
    expect(r.serving_unit).toBe('g');
  });

  it('works out alcohol from the strength in the label text', () => {
    const drink = { serving_size: 50, serving_unit: 'ml' };
    const read = toLabelScanResult(
      label({ ...drink, ocr_text: 'Cream liqueur 17% vol Serving size 50 ml' })
    );
    expect(read.abv_percent).toBe(17);
    expect(read.alcohol_g).toBeCloseTo(6.707, 3);

    const per100 = toLabelScanResult(
      label({ ...drink, values_are_per_100: true, ocr_text: 'Alc. 17% vol' })
    );
    expect(per100.alcohol_g).toBeCloseTo(13.413, 3);

    const none = toLabelScanResult(label({ ocr_text: 'Fat 7 g 9%' }));
    expect(none.abv_percent).toBeNull();
    expect(none.alcohol_g).toBeNull();
  });

  it('reads caffeine from the label text and works out the water', () => {
    const drink = {
      serving_size: 250,
      serving_unit: 'ml',
      carbs: 27.5,
      protein: 0,
      fat: 0,
    };
    const energy = 'High caffeine content (32 mg/100 ml)';
    expect(
      toLabelScanResult(label({ ...drink, ocr_text: energy }))
    ).toMatchObject({ caffeine_mg: 80, water_ml: 233 });
    expect(
      toLabelScanResult(
        label({
          ...drink,
          values_are_per_100: true,
          carbs: 11,
          ocr_text: energy,
        })
      )
    ).toMatchObject({ caffeine_mg: 32, water_ml: 93 });
    // A bare amount on a per 100 ml label may be for the whole can.
    expect(
      toLabelScanResult(
        label({
          ...drink,
          values_are_per_100: true,
          ocr_text: 'Caffeine 80 mg',
        })
      ).caffeine_mg
    ).toBeNull();
    expect(toLabelScanResult(label({ ocr_text: 'Protein 4 g' }))).toMatchObject(
      { caffeine_mg: null, water_ml: null }
    );
  });

  it('scales per serving caffeine only by the serving size line', () => {
    const text =
      'Serving size 250 ml\nNutrition per 100 ml\nCaffeine 80 mg per serving';
    const per100 = {
      serving_size: 250,
      serving_unit: 'ml',
      values_are_per_100: true,
      ocr_text: text,
    };
    expect(toLabelScanResult(label(per100)).caffeine_mg).toBe(32);
    // A 100 ml size is the header, not the serving, so nothing is scaled.
    expect(
      toLabelScanResult(label({ ...per100, serving_size: 100 })).caffeine_mg
    ).toBeNull();
  });

  it('returns the mapped result when the model output is valid', async () => {
    mockModule.scanLabel.mockResolvedValue(
      label({
        ocr_text: 'Serving size 40g Calories 180 Protein 4 Carbs 26 Fat 7',
      })
    );
    const r = await scanLabelOnDevice('b64');
    expect(r?.calories).toBe(180);
    expect(r?.vitamin_c).toBeNull();
  });

  it('falls back when the serving size is not printed', async () => {
    mockModule.scanLabel.mockResolvedValue(
      label({
        serving_size: 40,
        ocr_text: 'Calories 180 Protein 4 Carbs 26 Fat 7',
      })
    );
    expect(await scanLabelOnDevice('b64')).toBeNull();
  });

  it('falls back when the label text could not be read', async () => {
    mockModule.scanLabel.mockResolvedValue(label({ ocr_text: '' }));
    expect(await scanLabelOnDevice('b64')).toBeNull();
  });

  it('falls back when a per-serving label has no serving size', async () => {
    mockModule.scanLabel.mockResolvedValue(
      label({
        serving_size: null,
        ocr_text: 'Calories 180 Protein 4 Carbs 26 Fat 7',
      })
    );
    expect(await scanLabelOnDevice('b64')).toBeNull();
  });

  it('keeps a per-100 label that has no serving size', async () => {
    mockModule.scanLabel.mockResolvedValue(
      label({
        serving_size: null,
        values_are_per_100: true,
        ocr_text: 'Calories 180 Protein 4 Carbs 26 Fat 7',
      })
    );
    const result = await scanLabelOnDevice('b64');
    expect(result?.serving_size).toBe(100);
    expect(result?.serving_unit).toBe('g');
  });

  it('returns null when unavailable, throwing, or implausible', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    expect(await scanLabelOnDevice('b64')).toBeNull();
    expect(mockModule.scanLabel).not.toHaveBeenCalled();

    mockModule.isAvailable.mockReturnValue(true);
    mockModule.scanLabel.mockRejectedValue(new Error('boom'));
    expect(await scanLabelOnDevice('b64')).toBeNull();

    mockModule.scanLabel.mockResolvedValue(label({ calories: 900 }));
    expect(await scanLabelOnDevice('b64')).toBeNull();
  });

  it('skips the on-device model when the setting is off', async () => {
    useAppPreferencesStore.setState({ onDeviceLabelScanEnabled: false });
    mockModule.scanLabel.mockResolvedValue(label());
    expect(await scanLabelOnDevice('b64')).toBeNull();
    expect(mockModule.scanLabel).not.toHaveBeenCalled();
  });

  it('keeps snapshot referentially stable when state has not changed', () => {
    const first = getOnDeviceLabelScanSnapshot();
    const second = getOnDeviceLabelScanSnapshot();
    expect(second).toBe(first);
    expect(first.status).toBe('available');
    expect(first.isAvailable).toBe(true);
  });

  it('resolves status synchronously from isAvailable when getAvailabilityStatus is absent', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    expect(await checkOnDeviceLabelScanStatus()).toBe('unavailable');
    expect(isOnDeviceLabelScanAvailable()).toBe(false);

    mockModule.isAvailable.mockReturnValue(true);
    expect(await checkOnDeviceLabelScanStatus()).toBe('available');
    expect(isOnDeviceLabelScanAvailable()).toBe(true);
  });

  it('checks Android async availability and caches the status', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus = jest
      .fn()
      .mockResolvedValueOnce('downloadable')
      .mockResolvedValueOnce('available')
      .mockRejectedValueOnce(new Error('AICore missing'));

    const listener = jest.fn();
    const unsubscribe = subscribeOnDeviceLabelScanStatus(listener);

    expect(await checkOnDeviceLabelScanStatus()).toBe('downloadable');
    expect(isOnDeviceLabelScanAvailable()).toBe(false);
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloadable',
      isAvailable: false,
      isChecking: false,
    });

    expect(await checkOnDeviceLabelScanStatus()).toBe('available');
    expect(isOnDeviceLabelScanAvailable()).toBe(true);
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'available',
      isAvailable: true,
      isChecking: false,
    });

    expect(await checkOnDeviceLabelScanStatus()).toBe('unavailable');
    expect(isOnDeviceLabelScanAvailable()).toBe(false);
    expect(listener).toHaveBeenCalled();

    unsubscribe();
  });

  it('confirms async Android availability before scanning directly', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus = jest.fn().mockResolvedValue('available');
    mockModule.scanLabel.mockResolvedValue(
      label({
        ocr_text: 'Serving size 40g Calories 180 Protein 4 Carbs 26 Fat 7',
      })
    );

    const result = await scanLabelOnDevice('b64');
    expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(1);
    expect(result?.calories).toBe(180);
    expect(isOnDeviceLabelScanAvailable()).toBe(true);
  });

  it('skips scanning on Android when model is only downloadable', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus = jest
      .fn()
      .mockResolvedValue('downloadable');

    expect(await scanLabelOnDevice('b64')).toBeNull();
    expect(mockModule.scanLabel).not.toHaveBeenCalled();
  });

  it('tracks download progress events, deduplicates calls, and cleans up listener', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    let resolveDownload!: (value: 'available' | 'unavailable') => void;
    mockModule.downloadModel = jest.fn(
      () =>
        new Promise<'available' | 'unavailable'>((resolve) => {
          resolveDownload = resolve;
        })
    );
    const remove = jest.fn();
    mockModule.addListener = jest.fn((_event, cb) => {
      progressListeners.push(cb);
      return { remove };
    });

    const first = downloadOnDeviceLabelScanModel();
    const second = downloadOnDeviceLabelScanModel();
    expect(mockModule.downloadModel).toHaveBeenCalledTimes(1);
    expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');

    progressListeners.forEach((cb) =>
      cb({
        status: 'progress',
        bytesDownloaded: 50 * 1024 * 1024,
        totalBytesToDownload: 100 * 1024 * 1024,
      })
    );
    expect(getOnDeviceLabelScanSnapshot().downloadProgress).toEqual({
      status: 'progress',
      bytesDownloaded: 50 * 1024 * 1024,
      totalBytesToDownload: 100 * 1024 * 1024,
    });

    resolveDownload('available');
    expect(await Promise.all([first, second])).toEqual([
      'available',
      'available',
    ]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'available',
      isAvailable: true,
      downloadProgress: null,
    });
  });

  it('handles model download failure safely', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.downloadModel = jest
      .fn()
      .mockRejectedValue(new Error('network error'));
    const remove = jest.fn();
    mockModule.addListener = jest.fn(() => ({ remove }));

    expect(await downloadOnDeviceLabelScanModel()).toBe('unavailable');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'unavailable',
      isAvailable: false,
      downloadProgress: null,
    });
  });

  it('does not let an in-flight status check clobber an active download', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    let resolveCheck!: (value: OnDeviceAvailabilityStatus) => void;
    mockModule.getAvailabilityStatus = jest.fn(
      () =>
        new Promise<OnDeviceAvailabilityStatus>((resolve) => {
          resolveCheck = resolve;
        })
    );
    let resolveDownload!: (value: 'available' | 'unavailable') => void;
    mockModule.downloadModel = jest.fn(
      () =>
        new Promise<'available' | 'unavailable'>((resolve) => {
          resolveDownload = resolve;
        })
    );
    const remove = jest.fn();
    mockModule.addListener = jest.fn((_event, cb) => {
      progressListeners.push(cb);
      return { remove };
    });

    const checkPromise = checkOnDeviceLabelScanStatus();
    const downloadPromise = downloadOnDeviceLabelScanModel();
    progressListeners.forEach((cb) =>
      cb({
        status: 'progress',
        bytesDownloaded: 25,
        totalBytesToDownload: 100,
      })
    );

    resolveCheck('downloadable');
    expect(await checkPromise).toBe('downloading');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloading',
      isAvailable: false,
      isChecking: false,
      downloadProgress: {
        status: 'progress',
        bytesDownloaded: 25,
        totalBytesToDownload: 100,
      },
    });

    resolveDownload('available');
    expect(await downloadPromise).toBe('available');
    expect(isOnDeviceLabelScanAvailable()).toBe(true);
  });

  it('does not let a rejecting status check clobber an active download', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    let rejectCheck!: (error: Error) => void;
    mockModule.getAvailabilityStatus = jest.fn(
      () =>
        new Promise<OnDeviceAvailabilityStatus>((_resolve, reject) => {
          rejectCheck = reject;
        })
    );
    let resolveDownload!: (value: 'available' | 'unavailable') => void;
    mockModule.downloadModel = jest.fn(
      () =>
        new Promise<'available' | 'unavailable'>((resolve) => {
          resolveDownload = resolve;
        })
    );
    mockModule.addListener = jest.fn((_event, cb) => {
      progressListeners.push(cb);
      return { remove: jest.fn() };
    });

    const checkPromise = checkOnDeviceLabelScanStatus();
    const downloadPromise = downloadOnDeviceLabelScanModel();
    progressListeners.forEach((cb) =>
      cb({
        status: 'progress',
        bytesDownloaded: 40,
        totalBytesToDownload: 100,
      })
    );

    rejectCheck(new Error('transient error'));
    expect(await checkPromise).toBe('downloading');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloading',
      downloadProgress: {
        status: 'progress',
        bytesDownloaded: 40,
        totalBytesToDownload: 100,
      },
    });

    resolveDownload('available');
    expect(await downloadPromise).toBe('available');
  });

  it('keeps isOnDeviceLabelScanAvailable aligned with cached status', async () => {
    mockModule.isAvailable.mockReturnValue(true);
    mockModule.getAvailabilityStatus = jest
      .fn()
      .mockResolvedValue('unavailable');

    expect(await checkOnDeviceLabelScanStatus()).toBe('unavailable');
    expect(getOnDeviceLabelScanSnapshot().isAvailable).toBe(false);
    expect(isOnDeviceLabelScanAvailable()).toBe(false);
  });

  it('ignores a stale pre-download check that resolves or rejects after download settles', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    let resolveCheck!: (value: OnDeviceAvailabilityStatus) => void;
    mockModule.getAvailabilityStatus = jest.fn(
      () =>
        new Promise<OnDeviceAvailabilityStatus>((resolve) => {
          resolveCheck = resolve;
        })
    );
    mockModule.downloadModel = jest.fn().mockResolvedValue('available');

    const staleCheck = checkOnDeviceLabelScanStatus();
    expect(await downloadOnDeviceLabelScanModel()).toBe('available');
    expect(getOnDeviceLabelScanSnapshot().status).toBe('available');

    resolveCheck('downloadable');
    expect(await staleCheck).toBe('available');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'available',
      isAvailable: true,
      isChecking: false,
    });

    // Also verify the rejecting stale check path.
    let rejectCheck!: (error: Error) => void;
    mockModule.getAvailabilityStatus = jest.fn(
      () =>
        new Promise<OnDeviceAvailabilityStatus>((_resolve, reject) => {
          rejectCheck = reject;
        })
    );
    const staleFailingCheck = checkOnDeviceLabelScanStatus();
    expect(await downloadOnDeviceLabelScanModel()).toBe('available');

    rejectCheck(new Error('late timeout'));
    expect(await staleFailingCheck).toBe('available');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'available',
      isAvailable: true,
      isChecking: false,
    });
  });

  it('keeps status downloading on progress completed event until downloadModel settles', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    let resolveDownload!: (value: 'available' | 'unavailable') => void;
    mockModule.downloadModel = jest.fn(
      () =>
        new Promise<'available' | 'unavailable'>((resolve) => {
          resolveDownload = resolve;
        })
    );
    mockModule.addListener = jest.fn((_event, cb) => {
      progressListeners.push(cb);
      return { remove: jest.fn() };
    });

    const downloadPromise = downloadOnDeviceLabelScanModel();
    progressListeners.forEach((cb) =>
      cb({
        status: 'completed',
        bytesDownloaded: 100,
        totalBytesToDownload: 100,
      })
    );

    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloading',
      isAvailable: false,
    });
    expect(isOnDeviceLabelScanAvailable()).toBe(false);

    resolveDownload('available');
    expect(await downloadPromise).toBe('available');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'available',
      isAvailable: true,
      downloadProgress: null,
    });
  });

  it('restores downloadable status after a transient download failure so the user can retry', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.downloadModel = jest
      .fn()
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce('unavailable');
    mockModule.getAvailabilityStatus = jest
      .fn()
      .mockResolvedValue('downloadable');

    expect(await downloadOnDeviceLabelScanModel()).toBe('unavailable');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloadable',
      isAvailable: false,
      downloadProgress: null,
    });

    expect(await downloadOnDeviceLabelScanModel()).toBe('unavailable');
    expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
      status: 'downloadable',
      isAvailable: false,
      downloadProgress: null,
    });
  });

  it('polls an external in-progress download until it settles and stops on unsubscribe', async () => {
    jest.useFakeTimers();
    try {
      mockModule.isAvailable.mockReturnValue(false);
      mockModule.getAvailabilityStatus = jest
        .fn()
        .mockResolvedValueOnce('downloading')
        .mockResolvedValueOnce('downloading')
        .mockResolvedValueOnce('available');

      const listener = jest.fn();
      const unsubscribe = subscribeOnDeviceLabelScanStatus(listener);

      expect(await checkOnDeviceLabelScanStatus()).toBe('downloading');
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');

      await jest.advanceTimersByTimeAsync(2000);
      expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(2);
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');

      await jest.advanceTimersByTimeAsync(2000);
      expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(3);
      expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
        status: 'available',
        isAvailable: true,
      });

      // No further polls once status leaves 'downloading'.
      await jest.advanceTimersByTimeAsync(6000);
      expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(3);

      // Verify unsubscribe cancels a pending poll timer cleanly.
      mockModule.getAvailabilityStatus.mockResolvedValue('downloading');
      expect(await checkOnDeviceLabelScanStatus()).toBe('downloading');
      unsubscribe();
      await jest.advanceTimersByTimeAsync(6000);
      expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(4);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps polling across bounded transient errors during external download and falls back after retry limit', async () => {
    jest.useFakeTimers();
    try {
      mockModule.isAvailable.mockReturnValue(false);
      mockModule.getAvailabilityStatus = jest
        .fn()
        .mockResolvedValueOnce('downloading')
        .mockRejectedValueOnce(new Error('transient 1'))
        .mockRejectedValueOnce(new Error('transient 2'))
        .mockResolvedValueOnce('available');

      const unsubscribe = subscribeOnDeviceLabelScanStatus(jest.fn());

      expect(await checkOnDeviceLabelScanStatus()).toBe('downloading');
      await jest.advanceTimersByTimeAsync(2000);
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');

      await jest.advanceTimersByTimeAsync(2000);
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');

      await jest.advanceTimersByTimeAsync(2000);
      expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
        status: 'available',
        isAvailable: true,
      });

      // Exceeding 3 consecutive transient errors transitions to unavailable and stops polling.
      mockModule.getAvailabilityStatus = jest
        .fn()
        .mockResolvedValueOnce('downloading')
        .mockRejectedValue(new Error('persistent failure'));

      expect(await checkOnDeviceLabelScanStatus()).toBe('downloading');
      await jest.advanceTimersByTimeAsync(2000); // error 1
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');
      await jest.advanceTimersByTimeAsync(2000); // error 2
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');
      await jest.advanceTimersByTimeAsync(2000); // error 3
      expect(getOnDeviceLabelScanSnapshot().status).toBe('downloading');
      await jest.advanceTimersByTimeAsync(2000); // error 4 -> exceeds bound
      expect(getOnDeviceLabelScanSnapshot()).toMatchObject({
        status: 'unavailable',
        isAvailable: false,
      });

      const callsAtFallback =
        mockModule.getAvailabilityStatus.mock.calls.length;
      await jest.advanceTimersByTimeAsync(6000);
      expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(
        callsAtFallback
      );
      unsubscribe();
    } finally {
      jest.useRealTimers();
    }
  });
});
