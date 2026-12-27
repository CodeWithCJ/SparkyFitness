import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { coachTemplateKey, coachTemplateText } from '@workspace/shared';

const WEEKLY = 'coaches.templates.weekly_review.weekly';
const WEEKLY_NO_TARGET = 'coaches.templates.weekly_review.weekly_no_target';

describe('coachTemplateKey', () => {
  it('uses the weekly text without a share of the target when the message has none', () => {
    expect(coachTemplateKey(WEEKLY, { days_logged: 6 })).toBe(WEEKLY_NO_TARGET);
    expect(
      coachTemplateKey(WEEKLY, {
        days_logged: 6,
        followed_target_percent: null,
      })
    ).toBe(WEEKLY_NO_TARGET);
    expect(coachTemplateKey(WEEKLY, null)).toBe(WEEKLY_NO_TARGET);
  });

  it('accepts zero under either name and ignores null values', () => {
    expect(
      coachTemplateKey(WEEKLY, { average_intake_percent_of_target: null })
    ).toBe(WEEKLY_NO_TARGET);
    expect(
      coachTemplateKey(WEEKLY, { average_intake_percent_of_target: 0 })
    ).toBe(WEEKLY);
    expect(
      coachTemplateKey(WEEKLY, { days_logged: 6, followed_target_percent: 92 })
    ).toBe(WEEKLY);
    expect(
      coachTemplateKey(WEEKLY, { days_logged: 6, followed_target_percent: 0 })
    ).toBe(WEEKLY);
  });

  it('leaves every other text alone', () => {
    expect(coachTemplateKey(WEEKLY_NO_TARGET, { days_logged: 6 })).toBe(
      WEEKLY_NO_TARGET
    );
    expect(
      coachTemplateKey('coaches.templates.nutrition.protein_low', undefined)
    ).toBe('coaches.templates.nutrition.protein_low');
    expect(coachTemplateKey('coaches.templates.custom.weekly', {})).toBe(
      'coaches.templates.custom.weekly'
    );
  });
});

describe('coachTemplateText', () => {
  it('passes a finished sentence through', () => {
    expect(coachTemplateText('Fibre is at 40% of your goal.')).toBe(
      'Fibre is at 40% of your goal.'
    );
    expect(coachTemplateText('Use {braces} as text')).toBe(
      'Use {braces} as text'
    );
  });

  it('refuses a sentence still waiting for a number', () => {
    for (const text of [
      'About {{followed_target_percent}}% of it.',
      'About {{ followed_target_percent }}% of it.',
      'About {{- followed_target_percent}}% of it.',
      'About {{followed_target_percent, number}}% of it.',
    ]) {
      expect(coachTemplateText(text)).toBeNull();
    }
  });

  it('refuses nothing to show', () => {
    expect(coachTemplateText('')).toBeNull();
    expect(coachTemplateText('   ')).toBeNull();
    expect(coachTemplateText(undefined)).toBeNull();
    expect(coachTemplateText({ text: 'object' })).toBeNull();
  });
});

describe('weekly review texts', () => {
  const catalogs = [
    '../SparkyFitnessFrontend/public/locales/en/translation.json',
    '../SparkyFitnessMobile/src/localization/locales/en/translation.json',
  ].map(
    (path) =>
      JSON.parse(
        readFileSync(new URL(path, new URL('../', import.meta.url)), 'utf8')
      ) as {
        coaches: { templates: { weekly_review: Record<string, string> } };
      }
  );

  it('describes average intake in both web and mobile English weekly reviews', () => {
    const expected =
      'Your week: your weighted average intake was about {{average_intake_percent_of_target}}% of your calorie target over {{days_logged}} logged days.';
    const webWeekly = catalogs[0]?.coaches.templates.weekly_review.weekly;
    const mobileWeekly =
      catalogs[1]?.coaches.templates.weekly_review.weekly_average_intake;
    expect(webWeekly).toBe(expected);
    expect(mobileWeekly).toBe(expected);
    expect(webWeekly).not.toContain('you followed your target');
    expect(mobileWeekly).not.toContain('you followed your target');
  });

  it('has the sibling text in both apps, quoting only what such a message carries', () => {
    for (const catalog of catalogs) {
      const texts = catalog.coaches.templates.weekly_review;
      const names = [
        ...(texts.weekly_no_target ?? '').matchAll(/\{\{\s*([\w.]+)/g),
      ].map((match) => match[1]);
      expect(names).toEqual(['days_logged']);
    }
  });
});
