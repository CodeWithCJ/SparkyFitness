import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';
import i18n from '../../src/localization/i18n';
import en from '../../src/localization/locales/en/translation.json';
import pl from '../../src/localization/locales/pl/translation.json';
import { useCoachTemplateText } from '../../src/hooks/useCoachTemplateText';
import { catalogText } from '../helpers/catalogText';

let mockMessage: Record<string, unknown> = {};
jest.mock('@assistant-ui/react-native', () => ({
  useAuiState: (select: (s: { message: unknown }) => unknown) =>
    select({ message: mockMessage }),
}));

const coachMessage = (coach: Record<string, unknown>) => ({
  role: 'assistant',
  metadata: {
    custom: {
      coach: {
        nudgeId: 'n1',
        coachId: 'c1',
        builtinKey: 'daily_outlook',
        name: null,
        because: [],
        source: 'template_fallback',
        ...coach,
      },
    },
  },
});

function TemplateText() {
  return <Text>{useCoachTemplateText() ?? 'Saved text'}</Text>;
}

beforeAll(() => {
  i18n.addResourceBundle('en', 'translation', en, true, true);
  i18n.addResourceBundle('pl', 'translation', pl, true, true);
});

afterEach(async () => {
  if (i18n.language !== 'en') {
    await i18n.changeLanguage('en');
  }
});

describe('useCoachTemplateText', () => {
  it('translates a daily outlook fallback message instead of showing raw facts', () => {
    mockMessage = coachMessage({
      builtinKey: 'daily_outlook',
      templateKey: 'coaches.templates.daily_outlook.outlook.normal',
      templateParams: {
        verdict: 'normal',
        sleep_minutes_vs_avg: -36,
        training_load_ratio: 1.1,
      },
    });
    const { getByText } = render(<TemplateText />);
    expect(
      getByText('A normal training day: sleep and training load look steady.')
    ).toBeTruthy();
  });

  it('interpolates parameters for a built-in coach template', () => {
    mockMessage = coachMessage({
      builtinKey: 'consistency',
      templateKey: 'coaches.templates.consistency.streak_30',
      templateParams: { logging_streak_days: 61 },
    });
    const { getByText } = render(<TemplateText />);
    expect(
      getByText('61 days of logging in a row. That is a real habit.')
    ).toBeTruthy();
  });

  it('fills the mobile weekly review from either percentage parameter name without adherence wording', () => {
    mockMessage = coachMessage({
      builtinKey: 'weekly_review',
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: {
        average_intake_percent_of_target: 150,
        days_logged: 6,
      },
    });
    const { getByText, rerender } = render(<TemplateText />);
    expect(
      getByText(
        'Your week: your weighted average intake was about 150% of your calorie target over 6 logged days.'
      )
    ).toBeTruthy();

    mockMessage = coachMessage({
      builtinKey: 'weekly_review',
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: {
        followed_target_percent: 88,
        days_logged: 5,
      },
    });
    rerender(<TemplateText />);
    expect(
      getByText(
        'Your week: your weighted average intake was about 88% of your calorie target over 5 logged days.'
      )
    ).toBeTruthy();
  });

  it('formats numeric template parameters using the active app locale and avoids stale non-English adherence wording', async () => {
    await i18n.changeLanguage('pl');
    mockMessage = coachMessage({
      builtinKey: 'recovery',
      templateKey: 'coaches.templates.recovery.protein_after_strength',
      templateParams: {
        protein_pct_of_goal: 61,
        hours_since_strength: 1.5,
      },
    });
    const { getByText, rerender } = render(<TemplateText />);
    expect(
      getByText(
        catalogText('pl', 'coaches.templates.recovery.protein_after_strength', {
          protein_pct_of_goal: '61',
          hours_since_strength: '1,5',
        })
      )
    ).toBeTruthy();

    // The weekly review reads the average intake key, never a catalog's legacy
    // `weekly` adherence key.
    mockMessage = coachMessage({
      builtinKey: 'weekly_review',
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: {
        average_intake_percent_of_target: 150,
        days_logged: 6,
      },
    });
    rerender(<TemplateText />);
    expect(
      getByText(
        catalogText(
          'pl',
          'coaches.templates.weekly_review.weekly_average_intake',
          { average_intake_percent_of_target: '150', days_logged: '6' }
        )
      )
    ).toBeTruthy();
  });

  it('swaps a weekly review without a target to its no-target sibling', () => {
    mockMessage = coachMessage({
      builtinKey: 'weekly_review',
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: { days_logged: 6 },
    });
    const { getByText } = render(<TemplateText />);
    expect(
      getByText(
        'No daily calorie target is set, so there is nothing to compare your 6 logged days with. Set one to see how closely you follow it.'
      )
    ).toBeTruthy();
  });

  it('translates coach quick questions', () => {
    mockMessage = coachMessage({
      builtinKey: 'habits',
      source: 'template',
      question: 'energy',
      templateKey: 'coaches.questions.energy.ask',
      templateParams: {},
    });
    const { getByText } = render(<TemplateText />);
    expect(getByText('How is your energy today?')).toBeTruthy();
  });

  it('falls back to saved text when a required parameter is missing or key is unknown', () => {
    mockMessage = coachMessage({
      builtinKey: 'nutrition',
      templateKey: 'coaches.templates.nutrition.protein_low',
      templateParams: {},
    });
    const { getByText, queryByText, rerender } = render(<TemplateText />);
    expect(getByText('Saved text')).toBeTruthy();
    expect(queryByText(/\{\{/)).toBeNull();

    mockMessage = coachMessage({
      builtinKey: null,
      name: 'Race prep',
      templateKey: 'coaches.templates.custom.r1',
      templateParams: { steps_pct_of_goal: 30 },
    });
    rerender(<TemplateText />);
    expect(getByText('Saved text')).toBeTruthy();
  });

  it('returns null for AI-authored coach messages and user messages', () => {
    mockMessage = coachMessage({ source: 'ai' });
    const { getByText, rerender } = render(<TemplateText />);
    expect(getByText('Saved text')).toBeTruthy();

    mockMessage = {
      role: 'user',
      metadata: {
        custom: {
          coach: {
            nudgeId: 'n1',
            coachId: 'c1',
            builtinKey: 'daily_outlook',
            name: null,
            because: [],
            source: 'template',
            templateKey: 'coaches.templates.daily_outlook.outlook.normal',
          },
        },
      },
    };
    rerender(<TemplateText />);
    expect(getByText('Saved text')).toBeTruthy();
  });
});
