import { mealTypeLabels, pickMealTypeForTime } from '@workspace/shared';

const breakfast = {
  id: 'system',
  name: 'Breakfast',
  user_id: null,
  default_time: '07:00',
};
const custom = {
  ...breakfast,
  id: 'custom',
  user_id: 'owner',
  default_time: '10:00',
};

it('returns the row chosen by time when categories share a name', () => {
  const chosen = pickMealTypeForTime([breakfast, custom], {
    hour: 10,
    minute: 5,
  });
  expect(chosen?.id).toBe(custom.id);
  expect(
    pickMealTypeForTime([custom, breakfast], { hour: 6, minute: 0 })?.id
  ).toBe(breakfast.id);
});

it('keeps labels distinct when a literal custom name already contains the suffix', () => {
  const literal = { ...custom, id: 'literal', name: 'Breakfast (Custom)' };
  const labels = mealTypeLabels(
    [breakfast, custom, literal],
    (type) => type.name,
    (name, type) => `${name} (${type.user_id != null ? 'Custom' : 'Default'})`
  );
  expect(labels.get(literal.id)).toBe(literal.name);
  expect(new Set(labels.values()).size).toBe(3);
});
