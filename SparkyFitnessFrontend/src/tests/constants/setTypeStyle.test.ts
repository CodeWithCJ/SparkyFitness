import { SET_TYPE_STYLES, setTypeStyle } from '@/constants/exercises';

// Presets created by the mobile app ('warmup') or MCP tools ('Warmup') keep
// the colour of the web's own label (#4130).
describe('setTypeStyle', () => {
  it('uses the colour of the matching web label for any spelling', () => {
    for (const value of ['Warm-up', 'Warmup', 'warmup']) {
      expect(setTypeStyle(value)).toBe(SET_TYPE_STYLES['Warm-up']);
    }
    for (const value of ['Drop Set', 'drop']) {
      expect(setTypeStyle(value)).toBe(SET_TYPE_STYLES['Drop Set']);
    }
    for (const value of ['Failure', 'failure']) {
      expect(setTypeStyle(value)).toBe(SET_TYPE_STYLES['Failure']);
    }
  });

  it('keeps the exact style of other web labels', () => {
    expect(setTypeStyle('AMRAP')).toBe(SET_TYPE_STYLES['AMRAP']);
    expect(setTypeStyle('Working Set')).toBe(SET_TYPE_STYLES['Working Set']);
  });

  it('falls back to the muted style for unknown or empty types', () => {
    expect(setTypeStyle('something')).toBe('bg-muted text-muted-foreground');
    expect(setTypeStyle(null)).toBe('bg-muted text-muted-foreground');
    expect(setTypeStyle(undefined)).toBe('bg-muted text-muted-foreground');
  });
});
