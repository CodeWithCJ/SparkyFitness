import { useState } from 'react';
import {
  computeDerivedBodyIndices,
  type CustomCategoriesResponse,
} from '@workspace/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CheckInForm } from '@/pages/CheckIn/CheckInForm';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Mirrors the two call shapes used here: a plain default string, and an
    // options object carrying `defaultValue` plus interpolation values.
    t: (_key: string, arg?: unknown, vars?: Record<string, unknown>) => {
      const options = arg as
        { defaultValue?: string; [key: string]: unknown } | undefined;
      let str = typeof arg === 'string' ? arg : (options?.defaultValue ?? _key);
      const values = vars ?? (typeof arg === 'object' ? options : undefined);
      if (values) {
        Object.entries(values).forEach(([name, value]) => {
          if (name !== 'defaultValue') {
            str = str.replace(`{{${name}}}`, String(value));
          }
        });
      }
      return str;
    },
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    measurementUnit: 'cm',
  }),
}));

const emptyPlaceholders = {
  weight: null,
  neck: null,
  waist: null,
  hips: null,
  height: null,
  bodyFatPercentage: null,
  bmr: null,
};

const defaultProps = {
  bodyFatPercentage: '',
  muscleMassKg: '',
  boneMassKg: '',
  bodyWaterPercentage: '',
  bmr: '',
  selectedDate: '2026-01-02',
  customCategories: [],
  customNotes: {},
  customPlaceholders: {},
  customValues: {},
  handleCalculateBodyFat: jest.fn(),
  handleSubmit: jest.fn(),
  height: '180',
  hips: '',
  loading: false,
  neck: '',
  placeholders: emptyPlaceholders,
  setBodyFatPercentage: jest.fn(),
  setMuscleMassKg: jest.fn(),
  setBoneMassKg: jest.fn(),
  setBodyWaterPercentage: jest.fn(),
  setBmr: jest.fn(),
  setCustomNotes: jest.fn(),
  setCustomValues: jest.fn(),
  setHeight: jest.fn(),
  setHips: jest.fn(),
  setNeck: jest.fn(),
  setSteps: jest.fn(),
  setUseMostRecentForCalculation: jest.fn(),
  setWaist: jest.fn(),
  setWeight: jest.fn(),
  shouldConvertCustomMeasurement: jest.fn(),
  steps: '',
  useMostRecentForCalculation: false,
  waist: '',
  weight: '',
};

describe('CheckInForm', () => {
  it.each([
    { bmr: '1601.4' },
    { bodyWaterPercentage: '52.34' },
    { bodyFatPercentage: '19.125' },
  ])(
    'allows saving an unrelated edit alongside a synced decimal %j',
    (reading) => {
      const handleSubmit = jest.fn(async (event: React.SubmitEvent) => {
        event.preventDefault();
      });
      render(
        <CheckInForm
          {...defaultProps}
          {...reading}
          waist="82"
          handleSubmit={handleSubmit}
        />
      );

      // Click the button so native input constraints run before React's handler.
      fireEvent.click(screen.getByRole('button', { name: 'Save Check-In' }));
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    }
  );

  it.each(['599.9', '6000.1'])('still rejects out-of-range BMR %s', (bmr) => {
    render(<CheckInForm {...defaultProps} bmr={bmr} />);
    expect(screen.getByLabelText('BMR (kcal)')).toBeInvalid();
  });

  it('renders the height input with the current height value', () => {
    render(<CheckInForm {...defaultProps} />);

    const heightInput = screen.getByLabelText('Height');

    expect(heightInput).toBeInTheDocument();
    expect(heightInput).toHaveValue(180);
  });

  it('shows carried-forward values as placeholders, not input values', () => {
    render(
      <CheckInForm
        {...defaultProps}
        weight=""
        placeholders={{ ...emptyPlaceholders, weight: 82.5 }}
      />
    );

    const weightInput = screen.getByLabelText('Weight');

    expect(weightInput).toHaveValue(null);
    expect(weightInput).toHaveAttribute('placeholder', '82.5');
  });

  it('prefers the entered value over the placeholder', () => {
    render(
      <CheckInForm
        {...defaultProps}
        weight="80"
        placeholders={{ ...emptyPlaceholders, weight: 82.5 }}
      />
    );

    expect(screen.getByLabelText('Weight')).toHaveValue(80);
  });

  it('adopts the carried-forward value when "Use last" is clicked', () => {
    const setWeight = jest.fn();
    render(
      <CheckInForm
        {...defaultProps}
        weight=""
        placeholders={{ ...emptyPlaceholders, weight: 82.5 }}
        setWeight={setWeight}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use last' }));

    expect(setWeight).toHaveBeenCalledWith('82.5');
  });

  it('hides "Use last" when the field already has a value', () => {
    render(
      <CheckInForm
        {...defaultProps}
        weight="80"
        placeholders={{ ...emptyPlaceholders, weight: 82.5 }}
      />
    );

    expect(
      screen.queryByRole('button', { name: 'Use last' })
    ).not.toBeInTheDocument();
  });

  describe('derived body indices', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    const indicesFor = (weightKg: number, waistCm: number) =>
      computeDerivedBodyIndices({
        weightKg,
        heightCm: 175,
        waistCm,
        hipsCm: 98,
        neckCm: 38,
        gender: 'male',
        ageYears: 35,
      });

    it('shows the BMI with its WHO category and the waist ratios', () => {
      render(
        <CheckInForm
          {...defaultProps}
          weight="70"
          height="175"
          waist="84"
          hips="98"
          neck="38"
          derivedIndices={indicesFor(70, 84)}
        />
      );

      expect(screen.getByTestId('derived-index-bmi')).toHaveTextContent(
        '22.9 kg/m²'
      );
      expect(screen.getByTestId('derived-index-bmi')).toHaveTextContent(
        'Normal'
      );
      expect(
        screen.getByTestId('derived-index-waistToHeight')
      ).toHaveTextContent('0.48');
      expect(screen.getByTestId('derived-index-waistToHip')).toHaveTextContent(
        'Reference below 0.90'
      );
      expect(
        screen.getByTestId('derived-index-relativeFatMass')
      ).toHaveTextContent('Estimate');
      expect(
        screen.getByTestId('derived-index-bodyFatEstimate')
      ).toHaveTextContent('%');
    });

    it('recalculates when the weight or waist in the form changes', () => {
      function StatefulDerivedForm() {
        const [weight, setWeight] = useState('70');
        const [waist, setWaist] = useState('84');
        return (
          <CheckInForm
            {...defaultProps}
            weight={weight}
            setWeight={setWeight}
            height="175"
            waist={waist}
            setWaist={setWaist}
            hips="98"
            neck="38"
            derivedIndices={indicesFor(
              parseFloat(weight) || 0,
              parseFloat(waist) || 0
            )}
          />
        );
      }
      render(<StatefulDerivedForm />);

      expect(screen.getByTestId('derived-index-bmi')).toHaveTextContent(
        '22.9 kg/m²'
      );

      const weightInput = screen.getByLabelText('Weight');
      fireEvent.change(weightInput, { target: { value: '90' } });
      fireEvent.blur(weightInput);
      const waistInput = screen.getByLabelText('Waist');
      fireEvent.change(waistInput, { target: { value: '96' } });
      fireEvent.blur(waistInput);

      // 90 kg at 175 cm is a BMI of 29.4 (overweight); waist 96/175 = 0.55.
      expect(screen.getByTestId('derived-index-bmi')).toHaveTextContent(
        '29.4 kg/m²'
      );
      expect(screen.getByTestId('derived-index-bmi')).toHaveTextContent(
        'Overweight'
      );
      expect(
        screen.getByTestId('derived-index-waistToHeight')
      ).toHaveTextContent('0.55');
    });

    it('hides an index the person unticks, and keeps the choice across visits and people', () => {
      const firstVisit = render(
        <CheckInForm
          {...defaultProps}
          activeUserId="person-a"
          weight="70"
          height="175"
          derivedIndices={indicesFor(70, 84)}
        />
      );

      fireEvent.click(screen.getByRole('checkbox', { name: 'BMI' }));

      expect(screen.queryByTestId('derived-index-bmi')).not.toBeInTheDocument();
      expect(screen.getByTestId('derived-index-waistToHeight')).toBeVisible();

      // Same person, later visit: the unticked index stays hidden.
      firstVisit.unmount();
      const secondVisit = render(
        <CheckInForm
          {...defaultProps}
          activeUserId="person-a"
          weight="70"
          height="175"
          derivedIndices={indicesFor(70, 84)}
        />
      );
      expect(screen.queryByTestId('derived-index-bmi')).not.toBeInTheDocument();

      // Another person on the same browser starts from the defaults.
      secondVisit.unmount();
      render(
        <CheckInForm
          {...defaultProps}
          activeUserId="person-b"
          weight="70"
          height="175"
          derivedIndices={indicesFor(70, 84)}
        />
      );
      expect(screen.getByTestId('derived-index-bmi')).toBeVisible();
    });

    it('stores the hidden indices, so an index added later is shown', () => {
      render(
        <CheckInForm
          {...defaultProps}
          activeUserId="person-a"
          derivedIndices={indicesFor(70, 84)}
        />
      );
      fireEvent.click(screen.getByRole('checkbox', { name: 'BMI' }));

      expect(
        JSON.parse(
          localStorage.getItem('sparky.hiddenDerivedBodyIndices.person-a') ?? ''
        )
      ).toEqual(['bmi']);

      fireEvent.click(screen.getByRole('checkbox', { name: 'BMI' }));
      expect(screen.getByTestId('derived-index-bmi')).toBeVisible();
    });

    it('shows the numeric BMI without its adult category in pregnancy', () => {
      render(
        <CheckInForm
          {...defaultProps}
          weight="70"
          height="175"
          derivedIndices={computeDerivedBodyIndices({
            weightKg: 90,
            heightCm: 175,
            waistCm: 84,
            gender: 'female',
            ageYears: 30,
            pregnant: true,
          })}
        />
      );

      const bmi = screen.getByTestId('derived-index-bmi');
      expect(bmi).toHaveTextContent('29.4 kg/m²');
      expect(bmi).not.toHaveTextContent('Overweight');
    });

    it('shows a note instead of the estimate when the day has a recorded body fat', () => {
      render(
        <CheckInForm
          {...defaultProps}
          derivedIndices={indicesFor(70, 84)}
          hasRecordedBodyFat
        />
      );
      expect(
        screen.queryByTestId('derived-index-bodyFatEstimate')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('derived-body-indices')).toHaveTextContent(
        'This day already has a body fat value'
      );
      expect(screen.getByTestId('derived-index-relativeFatMass')).toBeVisible();

      // Only the estimate left ticked: the note stands alone, not beside the
      // hint to enter measurements.
      for (const name of [
        'BMI',
        'Waist-to-height ratio',
        'Waist-to-hip ratio',
        'Relative Fat Mass',
      ]) {
        fireEvent.click(screen.getByRole('checkbox', { name }));
      }
      expect(screen.getByTestId('derived-body-indices')).not.toHaveTextContent(
        'Enter weight and height'
      );
    });

    it('shows no derived rows without computable inputs', () => {
      render(
        <CheckInForm
          {...defaultProps}
          derivedIndices={computeDerivedBodyIndices({})}
        />
      );

      expect(screen.queryByTestId('derived-index-bmi')).not.toBeInTheDocument();
      expect(screen.getByTestId('derived-body-indices')).toHaveTextContent(
        'Enter weight and height'
      );
    });
  });

  it('hides "Use last" when there is no carried-forward value', () => {
    render(<CheckInForm {...defaultProps} weight="" />);

    expect(
      screen.queryByRole('button', { name: 'Use last' })
    ).not.toBeInTheDocument();
  });

  describe('measurement field layout', () => {
    const categories: CustomCategoriesResponse[] = [
      {
        id: 'sample-size',
        name: 'A long custom measurement label that can wrap across lines',
        display_name: null,
        measurement_type: 'cm',
        frequency: 'Daily',
        data_type: 'numeric',
      },
      {
        id: 'sample-text',
        name: 'Sample journal',
        display_name: null,
        measurement_type: 'text',
        frequency: 'Daily',
        data_type: 'text',
      },
    ];
    const fieldIds = [
      'weight',
      'height',
      'steps',
      'neck',
      'waist',
      'hips',
      'bodyFat',
      'muscleMass',
      'boneMass',
      'bodyWater',
      'bmr',
      'custom-sample-size',
      'custom-sample-text',
    ];

    it('shares responsive header/control tracks for all fields, with or without actions', () => {
      const props = {
        ...defaultProps,
        customCategories: categories,
        placeholders: { ...emptyPlaceholders, weight: 72.5 },
        customPlaceholders: { 'sample-size': 28 },
      };
      const { container, rerender } = render(<CheckInForm {...props} />);

      // jsdom cannot measure geometry. Guard the shared layout contract here;
      // input baselines and wrapping also need a real-browser check.
      const assertLayout = () => {
        const grid = container.querySelector('form > div')!;
        expect(grid).toHaveClass('grid-cols-1', 'md:grid-cols-2');
        expect(grid.children).toHaveLength(fieldIds.length);
        Array.from(grid.children).forEach((field, index) => {
          expect(field).toHaveClass(
            'min-w-0',
            'gap-1',
            'md:row-span-2',
            'md:grid-rows-subgrid'
          );
          const header = field.children[0]!;
          expect(header).toHaveClass('min-h-7', 'min-w-0', 'flex-wrap');
          expect(header.querySelector('label')).toHaveAttribute(
            'for',
            fieldIds[index]
          );
          expect(header.querySelector('label')).toHaveClass('break-words');
          expect(field.children[1]!.querySelector('input[id]')).toHaveAttribute(
            'id',
            fieldIds[index]
          );
        });
        for (const category of categories) {
          const value = container.querySelector(`#custom-${category.id}`)!;
          const notes = container.querySelector(
            `#custom-notes-${category.id}`
          )!;
          expect(notes).toHaveClass('mt-2');
          expect(value.compareDocumentPosition(notes)).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING
          );
        }
      };

      assertLayout();
      expect(screen.getAllByRole('button', { name: 'Use last' })).toHaveLength(
        2
      );

      rerender(
        <CheckInForm
          {...props}
          weight="72.5"
          customValues={{ 'sample-size': '28' }}
        />
      );
      expect(
        screen.queryByRole('button', { name: 'Use last' })
      ).not.toBeInTheDocument();
      assertLayout();
    });

    it('keeps body-fat actions separate from form submission', () => {
      const handleSubmit = jest.fn();
      const handleCalculateBodyFat = jest.fn();
      const setUseMostRecentForCalculation = jest.fn();
      const setBodyFatPercentage = jest.fn();
      render(
        <CheckInForm
          {...defaultProps}
          handleSubmit={handleSubmit}
          handleCalculateBodyFat={handleCalculateBodyFat}
          setUseMostRecentForCalculation={setUseMostRecentForCalculation}
          setBodyFatPercentage={setBodyFatPercentage}
          placeholders={{ ...emptyPlaceholders, bodyFatPercentage: 21.5 }}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Use last' }));
      expect(setBodyFatPercentage).toHaveBeenCalledWith('21.5');
      fireEvent.click(screen.getByRole('switch', { name: 'Use Recent' }));
      expect(setUseMostRecentForCalculation).toHaveBeenCalledWith(true);
      fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
      expect(handleCalculateBodyFat).toHaveBeenCalledTimes(1);
      expect(handleSubmit).not.toHaveBeenCalled();
    });

    it('preserves custom values and notes when adopting and editing measurements', () => {
      function StatefulForm() {
        const [customValues, setCustomValues] = useState<
          Record<string, string>
        >({});
        const [customNotes, setCustomNotes] = useState<Record<string, string>>({
          'sample-size': 'Synthetic note',
        });
        return (
          <CheckInForm
            {...defaultProps}
            customCategories={categories}
            shouldConvertCustomMeasurement={(unit) => unit === 'cm'}
            customValues={customValues}
            customNotes={customNotes}
            setCustomValues={setCustomValues}
            setCustomNotes={setCustomNotes}
            customPlaceholders={{
              'sample-size': 28,
              'sample-text': 'Sample text',
            }}
          />
        );
      }
      const { container } = render(<StatefulForm />);
      const size = screen.getByLabelText(`${categories[0]!.name} (cm)`);
      const journal = screen.getByLabelText('Sample journal (text)');
      const sizeField = size.closest('.md\\:row-span-2')!;
      fireEvent.click(
        within(sizeField as HTMLElement).getByRole('button', {
          name: 'Use last',
        })
      );
      expect(size).toHaveValue(28);
      expect(container.querySelector('#custom-notes-sample-size')).toHaveValue(
        'Synthetic note'
      );

      fireEvent.change(size, { target: { value: '30.5' } });
      fireEvent.blur(size);
      fireEvent.change(journal, { target: { value: 'Updated sample' } });
      fireEvent.change(container.querySelector('#custom-notes-sample-text')!, {
        target: { value: 'Another synthetic note' },
      });
      expect(size).toHaveValue(30.5);
      expect(journal).toHaveValue('Updated sample');
      expect(container.querySelector('#custom-notes-sample-size')).toHaveValue(
        'Synthetic note'
      );
      expect(container.querySelector('#custom-notes-sample-text')).toHaveValue(
        'Another synthetic note'
      );
      expect(
        screen.queryByRole('button', { name: 'Use last' })
      ).not.toBeInTheDocument();
    });
  });

  it('asks a yes/no category with two buttons instead of a text box', () => {
    const setCustomValues = jest.fn();
    render(
      <CheckInForm
        {...defaultProps}
        customCategories={[
          {
            id: 'routine',
            name: 'Brush teeth',
            display_name: null,
            measurement_type: 'yes/no',
            frequency: 'Daily',
            data_type: 'boolean',
          },
        ]}
        customValues={{ routine: 'true' }}
        setCustomValues={setCustomValues}
      />
    );

    const group = screen.getByRole('group', { name: 'Brush teeth' });
    expect(within(group).getByRole('button', { name: 'Yes' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(within(group).getByRole('button', { name: 'No' }));
    const update = setCustomValues.mock.calls[0]![0];
    expect(update({})).toEqual({ routine: 'false' });
    fireEvent.click(within(group).getByRole('button', { name: 'Clear' }));
    const clear = setCustomValues.mock.calls[1]![0];
    expect(clear({ routine: 'true' })).toEqual({ routine: '' });
    // A second click on the selected answer unselects it.
    fireEvent.click(within(group).getByRole('button', { name: 'Yes' }));
    const unselect = setCustomValues.mock.calls[2]![0];
    expect(unselect({ routine: 'true' })).toEqual({ routine: '' });
  });

  describe('custom category previous values', () => {
    const numericCategory = {
      id: 'cat-1',
      name: 'Chest',
      display_name: 'Chest',
      measurement_type: 'cm',
      frequency: 'Daily',
      data_type: 'numeric',
    };
    const textCategory = {
      id: 'cat-2',
      name: 'Notes Field',
      display_name: 'Notes Field',
      measurement_type: '',
      frequency: 'Daily',
      data_type: 'text',
    };

    it('shows a previous custom value as a placeholder, not an input value', () => {
      render(
        <CheckInForm
          {...defaultProps}
          customCategories={[numericCategory]}
          customValues={{}}
          customPlaceholders={{ 'cat-1': '97.5' }}
        />
      );

      const field = screen.getByLabelText('Chest (cm)');
      expect(field).toHaveAttribute('placeholder', '97.5');
      expect(field).toHaveValue(null);
    });

    it('adopts a custom previous value through "Use last"', () => {
      const setCustomValues = jest.fn();
      render(
        <CheckInForm
          {...defaultProps}
          customCategories={[numericCategory]}
          customValues={{}}
          customPlaceholders={{ 'cat-1': '97.5' }}
          setCustomValues={setCustomValues}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Use last' }));

      expect(setCustomValues).toHaveBeenCalled();
    });

    it('does not offer a custom previous value when the day already has one', () => {
      render(
        <CheckInForm
          {...defaultProps}
          customCategories={[numericCategory]}
          customValues={{ 'cat-1': '99' }}
          customPlaceholders={{ 'cat-1': '97.5' }}
        />
      );

      expect(screen.getByLabelText('Chest (cm)')).toHaveValue(99);
      expect(
        screen.queryByRole('button', { name: 'Use last' })
      ).not.toBeInTheDocument();
    });

    it('uses a text custom value verbatim as the placeholder', () => {
      const { container } = render(
        <CheckInForm
          {...defaultProps}
          customCategories={[textCategory]}
          customValues={{}}
          customPlaceholders={{ 'cat-2': 'felt strong' }}
        />
      );

      const field = container.querySelector('#custom-cat-2');
      expect(field).toHaveAttribute('placeholder', 'felt strong');
    });

    it('renders no custom placeholder when none was loaded', () => {
      const { container } = render(
        <CheckInForm
          {...defaultProps}
          customCategories={[numericCategory]}
          customValues={{}}
          customPlaceholders={{}}
        />
      );

      // With nothing loaded the field falls back to its generic prompt, so no
      // number appears where a previous value would be.
      expect(container.querySelector('#custom-cat-1')).toHaveAttribute(
        'placeholder',
        'Enter chest'
      );
    });
  });
});
