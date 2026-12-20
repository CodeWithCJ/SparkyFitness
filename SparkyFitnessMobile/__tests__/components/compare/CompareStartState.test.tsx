import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import CompareStartState from '../../../src/components/compare/CompareStartState';
import { initializeI18n } from '../../../src/localization/i18n';
import { SUGGESTED_QUESTIONS } from '@workspace/shared';

let mockMindfulnessOn = true;
jest.mock('../../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key !== 'mindfulness' || mockMindfulnessOn,
  }),
}));

describe('CompareStartState', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    mockMindfulnessOn = true;
  });

  it('leaves out questions on meditation while mindfulness is off in the app (#3487)', () => {
    mockMindfulnessOn = false;
    const recent = [
      { a: 'meditated', b: 'mood', choice: 'sinceHabit' } as const,
      { a: 'mood', b: 'energy', choice: 'sameDay' } as const,
    ];
    const { getAllByTestId, queryByTestId, queryByText } = render(
      <CompareStartState recent={recent} onPick={jest.fn()} />
    );
    expect(getAllByTestId(/^compare-suggestion-/)).toHaveLength(
      SUGGESTED_QUESTIONS.length - 1
    );
    expect(
      queryByTestId('compare-suggestion-meditated-mood-sameDay')
    ).toBeNull();
    expect(getAllByTestId(/^compare-recent-/)).toHaveLength(1);
    expect(
      queryByTestId('compare-recent-meditated-mood-sinceHabit')
    ).toBeNull();
    expect(
      queryByText('Since I started meditating regularly, has mood changed?')
    ).toBeNull();
  });

  it('hides the recent list when every recent question is on meditation', () => {
    mockMindfulnessOn = false;
    const recent = [{ a: 'meditated', b: 'mood', choice: 'sameDay' } as const];
    const { queryByText } = render(
      <CompareStartState recent={recent} onPick={jest.fn()} />
    );
    expect(queryByText('Your recent questions')).toBeNull();
  });

  it('lists the four suggestions and hides recent when empty', () => {
    const { getByText, queryByText, getAllByTestId } = render(
      <CompareStartState recent={[]} onPick={jest.fn()} />
    );
    expect(getByText('Try one of these')).toBeTruthy();
    expect(getAllByTestId(/^compare-suggestion-/)).toHaveLength(4);
    expect(
      getByText("Does last night's time asleep go with energy that day?")
    ).toBeTruthy();
    expect(queryByText('Your recent questions')).toBeNull();
  });

  it('shows recent questions and reports a tap', () => {
    const onPick = jest.fn();
    const recent = [{ a: 'mood', b: 'energy', choice: 'sameDay' } as const];
    const { getByText } = render(
      <CompareStartState recent={recent} onPick={onPick} />
    );
    expect(getByText('Your recent questions')).toBeTruthy();
    fireEvent.press(getByText('Does mood go with energy the same day?'));
    expect(onPick).toHaveBeenCalledWith(recent[0]);
    fireEvent.press(getByText('Does meditating go with mood the same day?'));
    expect(onPick).toHaveBeenCalledWith(SUGGESTED_QUESTIONS[1]);
  });

  it('reads a since question as the since sentence', () => {
    const recent = [
      { a: 'meditated', b: 'mood', choice: 'sinceHabit' } as const,
    ];
    const { getByText } = render(
      <CompareStartState recent={recent} onPick={jest.fn()} />
    );
    expect(
      getByText('Since I started meditating regularly, has mood changed?')
    ).toBeTruthy();
  });
});
