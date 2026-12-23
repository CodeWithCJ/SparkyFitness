import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from 'i18next';
import en from '../../../public/locales/en/translation.json';
import { useCoachTemplateText } from '@/hooks/Coaches/useCoachTemplateText';

// Real i18next with the English file, not the component mock: a value the
// message does not carry stays as a raw `{{name}}` in the text.
let mockMessage: Record<string, unknown> = {};
jest.mock('@assistant-ui/react', () => ({
  useAuiState: (select: (s: { message: unknown }) => unknown) =>
    select({ message: mockMessage }),
}));

const weeklyReview = (coach: Record<string, unknown>) => ({
  role: 'assistant',
  metadata: {
    custom: {
      coach: {
        nudgeId: 'n1',
        coachId: 'c1',
        builtinKey: 'weekly_review',
        name: null,
        because: [],
        source: 'template',
        ...coach,
      },
    },
  },
});

function TemplateText() {
  return <p>{useCoachTemplateText() ?? 'Saved text'}</p>;
}

beforeAll(() => {
  i18n.addResourceBundle('en', 'translation', en, true, true);
});

describe('useCoachTemplateText', () => {
  it('reads a weekly review with no calorie target from its own text', () => {
    mockMessage = weeklyReview({
      templateKey: 'coaches.templates.weekly_review.weekly_no_target',
      templateParams: { days_logged: 6 },
    });
    render(<TemplateText />);
    expect(
      screen.getByText(
        'No daily calorie target is set, so there is nothing to compare your 6 logged days with. Set one to see how closely you follow it.'
      )
    ).toBeInTheDocument();
  });

  it('renders a stored weekly percentage under its original name', () => {
    mockMessage = weeklyReview({
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: { followed_target_percent: 92, days_logged: 6 },
    });
    render(<TemplateText />);
    expect(
      screen.getByText(
        'Your week: your weighted average intake was about 92% of your calorie target over 6 logged days.'
      )
    ).toBeInTheDocument();
  });

  it('fills a legacy translation from the current intake percentage', () => {
    const key = 'coaches.templates.weekly_review.weekly';
    const original = en.coaches.templates.weekly_review.weekly;
    i18n.addResource('en', 'translation', key, '{{followed_target_percent}}%');
    try {
      mockMessage = weeklyReview({
        templateKey: key,
        templateParams: {
          average_intake_percent_of_target: 80,
          days_logged: 6,
        },
      });
      render(<TemplateText />);
      expect(screen.getByText('80%')).toBeInTheDocument();
    } finally {
      i18n.addResource('en', 'translation', key, original);
    }
  });

  it('reads an older weekly review saved without a target from the no-target text', () => {
    mockMessage = weeklyReview({
      templateKey: 'coaches.templates.weekly_review.weekly',
      templateParams: { days_logged: 6 },
    });
    render(<TemplateText />);
    expect(
      screen.getByText(
        'No daily calorie target is set, so there is nothing to compare your 6 logged days with. Set one to see how closely you follow it.'
      )
    ).toBeInTheDocument();
  });

  it('shows the saved text, not a raw placeholder, when a number is missing', () => {
    mockMessage = weeklyReview({
      builtinKey: 'nutrition',
      templateKey: 'coaches.templates.nutrition.protein_low',
      templateParams: {},
    });
    render(<TemplateText />);
    expect(screen.getByText('Saved text')).toBeInTheDocument();
    expect(screen.queryByText(/\{\{/)).not.toBeInTheDocument();
  });

  it('leaves a message the AI wrote to the saved text', () => {
    mockMessage = weeklyReview({ source: 'ai' });
    render(<TemplateText />);
    expect(screen.getByText('Saved text')).toBeInTheDocument();
  });
});
