import { describe, expect, it } from 'vitest';
import {
  emptyRecipeDraft,
  emptyStepDraft,
  recipeDraftFromMeal,
  recipeDraftToFields,
} from '@workspace/shared';

describe('recipeDraft', () => {
  it('turns a meal into editor text and back without changes', () => {
    const meal = {
      prep_minutes: 10,
      cook_minutes: null,
      source_url: 'https://example.com/r',
      tags: ['Dinner'],
      recipe_steps: [
        { text: 'Boil', section: 'Pasta', timer_seconds: 540 },
        { text: 'Serve', section: null, timer_seconds: null },
      ],
    };
    const draft = recipeDraftFromMeal(meal);
    expect(draft.prepMinutes).toBe('10');
    expect(draft.cookMinutes).toBe('');
    expect(draft.steps[0]?.timerMinutes).toBe('9');
    expect(recipeDraftToFields(draft)).toEqual({ ok: true, fields: meal });
  });

  it('sends cleared values so a save clears them on the server', () => {
    expect(recipeDraftToFields(emptyRecipeDraft())).toEqual({
      ok: true,
      fields: {
        prep_minutes: null,
        cook_minutes: null,
        source_url: null,
        tags: [],
        recipe_steps: [],
      },
    });
  });

  it('drops empty steps and converts timer minutes to seconds', () => {
    const draft = {
      ...emptyRecipeDraft(),
      steps: [
        { ...emptyStepDraft(), text: 'Rest', timerMinutes: '1,5' },
        emptyStepDraft(),
      ],
    };
    const result = recipeDraftToFields(draft);
    expect(result.ok && result.fields.recipe_steps).toEqual([
      { text: 'Rest', section: null, timer_seconds: 90 },
    ]);
  });

  it('names the field that is wrong', () => {
    const base = emptyRecipeDraft();
    expect(recipeDraftToFields({ ...base, prepMinutes: 'soon' })).toEqual({
      ok: false,
      error: 'prepMinutes',
    });
    expect(recipeDraftToFields({ ...base, sourceUrl: 'example.com' })).toEqual({
      ok: false,
      error: 'sourceUrl',
    });
    expect(
      recipeDraftToFields({
        ...base,
        steps: [{ ...emptyStepDraft(), text: 'Bake', timerMinutes: '-2' }],
      })
    ).toEqual({ ok: false, error: 'timer' });
  });
});
