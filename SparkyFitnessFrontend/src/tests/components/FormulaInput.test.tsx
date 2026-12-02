import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FormulaInput } from '@/pages/Reports/CustomReports/FormulaInput';
import {
  matchingFormulaFields,
  type FormulaField,
} from '@/pages/Reports/CustomReports/formulaSuggestions';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const fields: FormulaField[] = [
  { name: 'protein', label: 'Protein', group: 'Food' },
  { name: 'weight', label: 'Weight', group: 'Body' },
  { name: 'systolic', label: 'Blood pressure (top number)', group: 'Body' },
  { name: 'diastolic', label: 'Blood pressure (bottom number)', group: 'Body' },
];

function Harness() {
  const [value, setValue] = React.useState('');
  return (
    <FormulaInput
      id="f"
      value={value}
      fields={fields}
      invalid={false}
      onChange={setValue}
    />
  );
}

const box = () => screen.getByRole('textbox') as HTMLInputElement;
const type = (text: string) =>
  fireEvent.change(box(), {
    target: { value: text, selectionStart: text.length },
  });

describe('matchingFormulaFields', () => {
  it('matches a name or a readable label, and nothing for nothing', () => {
    expect(matchingFormulaFields(fields, 'pro').map((f) => f.name)).toEqual([
      'protein',
    ]);
    expect(matchingFormulaFields(fields, 'blood').map((f) => f.name)).toEqual([
      'systolic',
      'diastolic',
    ]);
    expect(matchingFormulaFields(fields, '')).toEqual([]);
    expect(matchingFormulaFields(fields, 'weight')).toEqual([]);
  });
});

describe('FormulaInput', () => {
  it('suggests fields as a name is typed and puts the chosen one in', () => {
    render(<Harness />);
    type('pro');
    fireEvent.click(screen.getByRole('option', { name: /protein/i }));
    expect(box().value).toBe('protein');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('completes only the word being typed, with the keyboard', () => {
    render(<Harness />);
    type('protein / blood');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('protein / diastolic');
  });

  it('closes the list on Escape and shows nothing after an operator', () => {
    render(<Harness />);
    type('wei');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    type('weight / ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
