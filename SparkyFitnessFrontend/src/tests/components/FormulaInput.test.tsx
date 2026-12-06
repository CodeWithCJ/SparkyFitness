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

  it('replaces the whole word when completing with the caret inside it', () => {
    render(<Harness />);
    type('protein / weight');
    // The caret sits after `pro`, with `tein` still to its right.
    fireEvent.change(box(), {
      target: { value: 'protin / weight', selectionStart: 3 },
    });
    fireEvent.click(screen.getByRole('option', { name: /protein/i }));
    expect(box().value).toBe('protein / weight');
  });

  it('leaves Shift+Tab to move back without taking a suggestion', () => {
    render(<Harness />);
    type('pro');
    const notPrevented = fireEvent.keyDown(box(), {
      key: 'Tab',
      shiftKey: true,
    });
    expect(notPrevented).toBe(true);
    expect(box().value).toBe('pro');
    fireEvent.keyDown(box(), { key: 'Tab' });
    expect(box().value).toBe('protein');
  });

  it('moves the caret at once when completing changes nothing, leaving no stale position', () => {
    render(<Harness />);
    type('protein / weight');
    fireEvent.change(box(), {
      target: { value: 'protein / weigh', selectionStart: 15 },
    });
    type('protein / weight');
    // Caret after `pro` in the already complete `protein`.
    box().setSelectionRange(3, 3);
    fireEvent.change(box(), {
      target: { value: 'protin / weight', selectionStart: 3 },
    });
    fireEvent.change(box(), {
      target: { value: 'protein / weight', selectionStart: 3 },
    });
    box().setSelectionRange(3, 3);
    fireEvent.click(screen.getByRole('option', { name: /protein/i }));
    expect(box().value).toBe('protein / weight');
    expect(box().selectionStart).toBe(7);
    // A later edit keeps the caret where the person put it.
    fireEvent.change(box(), {
      target: { value: 'protein / weight + 1', selectionStart: 20 },
    });
    expect(box().selectionStart).toBe(20);
  });

  it('leaves Enter to an input method that is still composing', () => {
    render(<Harness />);
    type('pro');
    const notPrevented = fireEvent.keyDown(box(), {
      key: 'Enter',
      isComposing: true,
    });
    expect(notPrevented).toBe(true);
    expect(box().value).toBe('pro');
  });

  it('does not complete a name that would take the formula past the length limit', () => {
    render(<Harness />);
    const atLimit = `${'1 + '.repeat(74)}pro`;
    expect(atLimit.length).toBeLessThanOrEqual(300);
    type(atLimit);
    fireEvent.click(screen.getByRole('option', { name: /protein/i }));
    expect(box().value).toBe(atLimit);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
