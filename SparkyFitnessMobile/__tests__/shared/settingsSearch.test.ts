import { rankSettings } from '@workspace/shared';

const entries = [
  { title: 'Rest timer sound', path: 'Workout' },
  { title: 'Default rest period', path: 'Workout' },
  { title: 'Theme', path: 'App Settings', keywords: 'dark mode light' },
  { title: 'Préférences', path: 'App Settings' },
];
const titles = (query: string) =>
  rankSettings(entries, query).map((entry) => entry.title);

describe('rankSettings', () => {
  it('finds nothing for an empty query', () => {
    expect(titles('  ')).toEqual([]);
  });

  it('puts titles that start with the query first', () => {
    expect(titles('rest')).toEqual(['Rest timer sound', 'Default rest period']);
  });

  it('matches other words and the path, needing every word', () => {
    expect(titles('dark mode')).toEqual(['Theme']);
    expect(titles('workout sound')).toEqual(['Rest timer sound']);
    expect(titles('dark workout')).toEqual([]);
  });

  it('ignores case and accents', () => {
    expect(titles('PREFER')).toEqual(['Préférences']);
  });
});
