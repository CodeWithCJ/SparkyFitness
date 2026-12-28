import type {
  OnDeviceAvailabilityStatus,
  OnDeviceSupplementExtraction,
} from '../../modules/on-device-nutrition';

jest.mock('../../modules/on-device-nutrition', () => ({
  __esModule: true,
  default: {
    isAvailable: jest.fn(),
    getAvailabilityStatus: undefined,
    scanLabel: jest.fn(),
    scanSupplementLabel: jest.fn(),
  },
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

import mockModuleImport from '../../modules/on-device-nutrition';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { __resetOnDeviceLabelScanStateForTests } from '../../src/services/onDeviceLabelScan';
import {
  groundSupplementLabel,
  scanSupplementLabelOnDevice,
} from '../../src/services/onDeviceSupplementScan';

const mockModule = mockModuleImport as unknown as {
  isAvailable: jest.Mock<boolean, []>;
  getAvailabilityStatus?: jest.Mock<Promise<OnDeviceAvailabilityStatus>, []>;
  scanLabel: jest.Mock;
  scanSupplementLabel: jest.Mock<
    Promise<OnDeviceSupplementExtraction>,
    [string]
  >;
};

const OCR = [
  'Supplement Facts',
  'Serving Size 2 Capsules',
  'Vitamin C 90 mg 100%',
  'Zinc 15 mg 136%',
  'Calcium 1,000 mg 77%',
].join('\n');

const extraction = (
  over: Partial<OnDeviceSupplementExtraction> = {}
): OnDeviceSupplementExtraction => ({
  name: 'Daily Multi',
  brand: 'Acme',
  form: 'Capsule',
  serving: '2 Capsules',
  ingredients: [
    { name: 'Vitamin C', amount: 90, unit: 'mg' },
    { name: 'Zinc', amount: 15, unit: 'mg' },
  ],
  ocr_text: OCR,
  ...over,
});

describe('groundSupplementLabel', () => {
  it('keeps lines whose name and amount are printed', () => {
    const label = groundSupplementLabel(extraction());

    expect(label).toEqual({
      name: 'Daily Multi',
      brand: 'Acme',
      form: 'capsule',
      serving: '2 Capsules',
      ingredients: [
        { name: 'Vitamin C', amount: 90, unit: 'mg' },
        { name: 'Zinc', amount: 15, unit: 'mg' },
      ],
    });
  });

  it('reads a thousands separator', () => {
    const label = groundSupplementLabel(
      extraction({
        ingredients: [{ name: 'Calcium', amount: 1000, unit: 'mg' }],
      })
    );
    expect(label?.ingredients).toHaveLength(1);
  });

  it('falls back when there is no recognised text to check against', () => {
    expect(groundSupplementLabel(extraction({ ocr_text: '' }))).toBeNull();
  });

  it('falls back when an invented amount is not on the label', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 40, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
  });

  it('reads a space as a thousands separator', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Calcium 1 200 mg',
          ingredients: [{ name: 'Calcium', amount: 200, unit: 'mg' }],
        })
      )
    ).toBeNull();
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Calcium 1 200 mg',
          ingredients: [{ name: 'Calcium', amount: 1200, unit: 'mg' }],
        })
      )?.ingredients
    ).toEqual([{ name: 'Calcium', amount: 1200, unit: 'mg' }]);
  });

  it('does not accept an amount when another unit is on the same line', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 90 mg Zinc 15 mcg',
          ingredients: [{ name: 'Zinc', amount: 90, unit: 'mg' }],
        })
      )
    ).toBeNull();
  });

  it('keeps ingredients separated when their units differ', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 90 mg; Zinc 15 mcg',
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 15, unit: 'mcg' },
          ],
        })
      )?.ingredients.map((i) => i.name)
    ).toEqual(['Vitamin C', 'Zinc']);
  });

  it('does not treat the digits of a leading-dot decimal as the amount', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C .5 mg',
          ingredients: [{ name: 'Vitamin C', amount: 5, unit: 'mg' }],
        })
      )
    ).toBeNull();
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C .5 mg',
          ingredients: [{ name: 'Vitamin C', amount: 0.5, unit: 'mg' }],
        })
      )?.ingredients
    ).toEqual([{ name: 'Vitamin C', amount: 0.5, unit: 'mg' }]);
  });

  it('does not take another ingredient amount from the same line', () => {
    const ocr_text = 'Vitamin C 90 mg; Zinc 15 mg';
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text,
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 90, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text,
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 15, unit: 'mg' },
          ],
        })
      )?.ingredients.map((i) => i.name)
    ).toEqual(['Vitamin C', 'Zinc']);
  });

  it('falls back when two ingredients share a line without a separator', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 90 mg Zinc 15 mg',
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 15, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
  });

  it('does not treat a percent daily value as the amount', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ingredients: [{ name: 'Vitamin C', amount: 100, unit: 'mg' }],
        })
      )
    ).toBeNull();
  });

  it('does not count a glued %DV as a second amount', () => {
    for (const ocr_text of [
      'Vitamin C 90 mg 100%DV',
      'Vitamin C 90 mg 100 DV',
    ]) {
      expect(
        groundSupplementLabel(
          extraction({
            ocr_text,
            ingredients: [{ name: 'Vitamin C', amount: 90, unit: 'mg' }],
          })
        )?.ingredients
      ).toEqual([{ name: 'Vitamin C', amount: 90, unit: 'mg' }]);
    }
  });

  it('does not borrow an amount from a similarly named ingredient', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: ['Vitamin C 90 mg', 'Vitamin D 15 mcg'].join('\n'),
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Vitamin D', amount: 90, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
  });

  it('keeps vitamins that share a word when each line matches', () => {
    const label = groundSupplementLabel(
      extraction({
        ocr_text: ['Vitamin C 90 mg', 'Vitamin D 15 mcg'].join('\n'),
        ingredients: [
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
          { name: 'Vitamin D', amount: 15, unit: 'mcg' },
        ],
      })
    );
    expect(label?.ingredients.map((i) => i.name)).toEqual([
      'Vitamin C',
      'Vitamin D',
    ]);
  });

  it('falls back when an amount is taken from a different line', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Zinc', amount: 90, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
  });

  it('drops one ungrounded line when most of the label checks out', () => {
    const label = groundSupplementLabel(
      extraction({
        ingredients: [
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
          { name: 'Zinc', amount: 15, unit: 'mg' },
          { name: 'Calcium', amount: 1000, unit: 'mg' },
          { name: 'Magnesium', amount: 400, unit: 'mg' },
        ],
      })
    );
    expect(label?.ingredients.map((i) => i.name)).toEqual([
      'Vitamin C',
      'Zinc',
      'Calcium',
    ]);
  });

  it('drops a form the app does not offer', () => {
    expect(
      groundSupplementLabel(extraction({ form: 'lozenge' }))?.form
    ).toBeNull();
  });

  it('falls back when the reading is outside the server schema', () => {
    expect(
      groundSupplementLabel(extraction({ name: 'A'.repeat(201) }))
    ).toBeNull();
  });

  it('normalizes microgram symbols (µg and μg) to match mcg', () => {
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: ['Vitamin D 25 µg 125%', 'Vitamin K 30 μg 25%'].join('\n'),
          ingredients: [
            { name: 'Vitamin D', amount: 25, unit: 'mcg' },
            { name: 'Vitamin K', amount: 30, unit: 'mcg' },
          ],
        })
      )?.ingredients
    ).toEqual([
      { name: 'Vitamin D', amount: 25, unit: 'mcg' },
      { name: 'Vitamin K', amount: 30, unit: 'mcg' },
    ]);

    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin D 25 mcg 125%',
          ingredients: [{ name: 'Vitamin D', amount: 25, unit: 'µg' }],
        })
      )?.ingredients
    ).toEqual([{ name: 'Vitamin D', amount: 25, unit: 'µg' }]);
  });

  it('grounds pipe-separated two-column supplement rows and rejects repeated-name rows', () => {
    const label = groundSupplementLabel(
      extraction({
        ocr_text: [
          'Thiamin 1.32 mg 110% | Selenium 55 mcg 100%',
          'Vitamin E 15 mg 100% | Magnesium 120 mg 29%',
        ].join('\n'),
        ingredients: [
          { name: 'Thiamin', amount: 1.32, unit: 'mg' },
          { name: 'Selenium', amount: 55, unit: 'mcg' },
          { name: 'Vitamin E', amount: 15, unit: 'mg' },
          { name: 'Magnesium', amount: 120, unit: 'mg' },
        ],
      })
    );
    expect(label?.ingredients.map((i) => [i.name, i.amount, i.unit])).toEqual([
      ['Thiamin', 1.32, 'mg'],
      ['Selenium', 55, 'mcg'],
      ['Vitamin E', 15, 'mg'],
      ['Magnesium', 120, 'mg'],
    ]);

    // Still rejects swapping amounts across the two columns.
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Thiamin 1.32 mg 110% | Selenium 55 mcg 100%',
          ingredients: [
            { name: 'Thiamin', amount: 55, unit: 'mcg' },
            { name: 'Selenium', amount: 1.32, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();

    // Composition percentages (parenthesized or not) stay attached to their ingredient,
    // including when the matched ingredient name itself starts inside parentheses.
    const composition = groundSupplementLabel(
      extraction({
        ocr_text: [
          'Vitamin A (100% as beta-carotene) 900 mcg 100%',
          'Vitamin D 100% as cholecalciferol 25 mcg 125% | Zinc 11 mg 100%',
          'Vitamin C (as Ascorbic Acid 100%) 90 mg',
        ].join('\n'),
        ingredients: [
          { name: 'Vitamin A', amount: 900, unit: 'mcg' },
          { name: 'Vitamin D', amount: 25, unit: 'mcg' },
          { name: 'Zinc', amount: 11, unit: 'mg' },
          { name: 'Ascorbic Acid', amount: 90, unit: 'mg' },
        ],
      })
    );
    expect(
      composition?.ingredients.map((i) => [i.name, i.amount, i.unit])
    ).toEqual([
      ['Vitamin A', 900, 'mcg'],
      ['Vitamin D', 25, 'mcg'],
      ['Zinc', 11, 'mg'],
      ['Ascorbic Acid', 90, 'mg'],
    ]);

    // Reject borrowing another column's amount across an in-segment % boundary without splitting the row.
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin A 100% Selenium 55 µg 100%',
          ingredients: [{ name: 'Vitamin A', amount: 55, unit: 'mcg' }],
        })
      )
    ).toBeNull();
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin A 100% DV Selenium 55 µg 100%',
          ingredients: [{ name: 'Vitamin A', amount: 55, unit: 'mcg' }],
        })
      )
    ).toBeNull();

    // Reject repeated ingredient names on a flattened multi-serving row so duplicate doses are not grounded.
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 500 mg 556% | Vitamin C 1000 mg 1111%',
          ingredients: [{ name: 'Vitamin C', amount: 500, unit: 'mg' }],
        })
      )
    ).toBeNull();
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 500 mg 556% | Vitamin C 1000 mg 1111%',
          ingredients: [
            { name: 'Vitamin C', amount: 500, unit: 'mg' },
            { name: 'Vitamin C', amount: 1000, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();
  });

  it('consumes each printed ingredient occurrence at most once', () => {
    // Repeating a single printed line when ungrounded share > 1/3 falls back to server.
    expect(
      groundSupplementLabel(
        extraction({
          ocr_text: 'Vitamin C 90 mg 100%',
          ingredients: [
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
            { name: 'Vitamin C', amount: 90, unit: 'mg' },
          ],
        })
      )
    ).toBeNull();

    // When ungrounded share <= 1/3, the duplicate entry is dropped so the dose is never doubled.
    const deduped = groundSupplementLabel(
      extraction({
        ocr_text: [
          'Vitamin C 90 mg 100%',
          'Vitamin D 25 mcg 125%',
          'Zinc 11 mg 100%',
        ].join('\n'),
        ingredients: [
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
          { name: 'Vitamin D', amount: 25, unit: 'mcg' },
          { name: 'Zinc', amount: 11, unit: 'mg' },
        ],
      })
    );
    expect(deduped?.ingredients.map((i) => [i.name, i.amount, i.unit])).toEqual(
      [
        ['Vitamin C', 90, 'mg'],
        ['Vitamin D', 25, 'mcg'],
        ['Zinc', 11, 'mg'],
      ]
    );

    // Two distinct printed rows still ground separately.
    const distinctRows = groundSupplementLabel(
      extraction({
        ocr_text: ['Vitamin C 90 mg 100%', 'Vitamin C 90 mg 100%'].join('\n'),
        ingredients: [
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
          { name: 'Vitamin C', amount: 90, unit: 'mg' },
        ],
      })
    );
    expect(
      distinctRows?.ingredients.map((i) => [i.name, i.amount, i.unit])
    ).toEqual([
      ['Vitamin C', 90, 'mg'],
      ['Vitamin C', 90, 'mg'],
    ]);

    // A broader ingredient name listed first cannot starve a more specific line
    // that only matches the earlier OCR row.
    const orderIndependent = groundSupplementLabel(
      extraction({
        ocr_text: [
          'Magnesium citrate 100 mg',
          'Magnesium 100 mg',
          'Zinc 15 mg',
        ].join('\n'),
        ingredients: [
          { name: 'Magnesium', amount: 100, unit: 'mg' },
          { name: 'Magnesium citrate', amount: 100, unit: 'mg' },
          { name: 'Zinc', amount: 15, unit: 'mg' },
        ],
      })
    );
    expect(
      orderIndependent?.ingredients.map((i) => [i.name, i.amount, i.unit])
    ).toEqual([
      ['Magnesium', 100, 'mg'],
      ['Magnesium citrate', 100, 'mg'],
      ['Zinc', 15, 'mg'],
    ]);
  });
});

describe('scanSupplementLabelOnDevice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetOnDeviceLabelScanStateForTests();
    useAppPreferencesStore.setState({ onDeviceLabelScanEnabled: true });
    mockModule.isAvailable.mockReturnValue(true);
    mockModule.getAvailabilityStatus = undefined;
  });

  it('is skipped while the on-device setting is off', async () => {
    useAppPreferencesStore.setState({ onDeviceLabelScanEnabled: false });

    expect(await scanSupplementLabelOnDevice('abc')).toBeNull();
    expect(mockModule.scanSupplementLabel).not.toHaveBeenCalled();
  });

  it('is skipped when Apple Intelligence is unavailable', async () => {
    mockModule.isAvailable.mockReturnValue(false);

    expect(await scanSupplementLabelOnDevice('abc')).toBeNull();
  });

  it('returns the grounded reading', async () => {
    mockModule.scanSupplementLabel.mockResolvedValue(extraction());

    const label = await scanSupplementLabelOnDevice('abc');

    expect(label?.ingredients).toHaveLength(2);
  });

  it('falls back when the model throws', async () => {
    mockModule.scanSupplementLabel.mockRejectedValue(new Error('boom'));

    expect(await scanSupplementLabelOnDevice('abc')).toBeNull();
  });

  it('checks async Android availability before scanning supplements directly', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus = jest.fn().mockResolvedValue('available');
    mockModule.scanSupplementLabel.mockResolvedValue(extraction());

    const label = await scanSupplementLabelOnDevice('abc');

    expect(mockModule.getAvailabilityStatus).toHaveBeenCalledTimes(1);
    expect(label?.ingredients).toHaveLength(2);
  });

  it('skips scanning supplements on Android when status is downloadable', async () => {
    mockModule.isAvailable.mockReturnValue(false);
    mockModule.getAvailabilityStatus = jest
      .fn()
      .mockResolvedValue('downloadable');

    expect(await scanSupplementLabelOnDevice('abc')).toBeNull();
    expect(mockModule.scanSupplementLabel).not.toHaveBeenCalled();
  });
});
