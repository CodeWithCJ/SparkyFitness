import {
  evaluateFormula,
  FORMULA_FUNCTIONS,
  FORMULA_MAX_LENGTH,
  FORMULA_MAX_NODES,
  isFormulaFunction,
  parseFormula,
} from '@workspace/shared';

const vars = new Set(['calories', 'protein', 'weight', 'a', 'b']);

function run(
  source: string,
  values: Record<string, number | null> = {}
): number | null {
  const parsed = parseFormula(source, vars);
  if (!parsed.ok) throw new Error(`${source}: ${parsed.error}`);
  return evaluateFormula(parsed.ast, values);
}

describe('parseFormula', () => {
  it('reads the names an expression uses, once each, in order', () => {
    const parsed = parseFormula('protein / weight + protein * 2', vars);
    expect(parsed.ok && parsed.variables).toEqual(['protein', 'weight']);
  });

  it('follows ordinary precedence and associativity', () => {
    expect(run('1 + 2 * 3')).toBe(7);
    expect(run('(1 + 2) * 3')).toBe(9);
    expect(run('10 - 4 - 3')).toBe(3);
    expect(run('100 / 5 / 2')).toBe(10);
    expect(run('2 ^ 3 ^ 2')).toBe(512);
  });

  it('binds unary minus looser than a power, as in mathematics', () => {
    expect(run('-2 ^ 2')).toBe(-4);
    expect(run('(-2) ^ 2')).toBe(4);
    expect(run('2 ^ -1')).toBe(0.5);
    expect(run('--3')).toBe(3);
    expect(run('+5')).toBe(5);
  });

  it('accepts decimals and rejects malformed numbers', () => {
    expect(run('.5 + 1.25')).toBe(1.75);
    const bad = parseFormula('1.2.3', vars);
    expect(!bad.ok && bad.code).toBe('bad_number');
  });

  it('calls the fixed functions', () => {
    expect(run('abs(-4)')).toBe(4);
    expect(run('round(2.456, 2)')).toBe(2.46);
    expect(run('round(2.5)')).toBe(3);
    expect(run('floor(2.9) + ceil(2.1)')).toBe(5);
    expect(run('sqrt(16)')).toBe(4);
    expect(run('pow(2, 10)')).toBe(1024);
    expect(run('min(3, 1, 2)')).toBe(1);
    expect(run('max(3, 1, 2)')).toBe(3);
    expect(run('ln(exp(2))')).toBeCloseTo(2, 12);
  });

  it('refuses a name that is not one of the series, and says which names it could use', () => {
    const parsed = parseFormula('calories + steps', vars);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.code).toBe('unknown_name');
      expect(parsed.params.name).toBe('steps');
      expect(parsed.params.allowed).toContain('calories');
      expect(parsed.position).toBe(11);
    }
  });

  it('refuses unknown functions and wrong argument counts', () => {
    const unknown = parseFormula('median(a, b)', vars);
    expect(!unknown.ok && unknown.code).toBe('unknown_function');
    const arity = parseFormula('abs(a, b)', vars);
    expect(!arity.ok && arity.code).toBe('wrong_arity');
    const tooFew = parseFormula('min(a)', vars);
    expect(!tooFew.ok && tooFew.code).toBe('wrong_arity');
  });

  it('refuses everything that is not arithmetic', () => {
    for (const source of [
      'a.b',
      'a[0]',
      'a; b',
      'a = 1',
      'a > b',
      '"x"',
      '`x`',
      'a ? b : 1',
      'a && b',
      '{}',
      'a % b',
      'function(){}',
    ]) {
      expect(parseFormula(source, vars).ok).toBe(false);
    }
  });

  it('cannot reach object internals through a name', () => {
    for (const source of [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
      'constructor(1)',
      'toString()',
      'a.constructor',
    ]) {
      expect(parseFormula(source, vars).ok).toBe(false);
    }
    expect(isFormulaFunction('constructor')).toBe(false);
    expect(isFormulaFunction('__proto__')).toBe(false);
    expect(isFormulaFunction('abs')).toBe(true);
    expect(Object.keys(FORMULA_FUNCTIONS)).toContain('round');
  });

  it('reports a syntax problem with where it is', () => {
    const empty = parseFormula('   ', vars);
    expect(!empty.ok && empty.code).toBe('empty');
    const open = parseFormula('(a + b', vars);
    expect(!open.ok && open.code).toBe('missing_close_paren');
    const ends = parseFormula('a +', vars);
    expect(!ends.ok && ends.code).toBe('unexpected_end');
    const stray = parseFormula('a b', vars);
    expect(!stray.ok && stray.code).toBe('unexpected_token');
    const extra = parseFormula('a + b)', vars);
    expect(!extra.ok && extra.position).toBe(5);
    const dangling = parseFormula('* a', vars);
    expect(!dangling.ok && dangling.code).toBe('unexpected_token');
  });

  it('enforces the length, size and depth limits without crashing', () => {
    const long = parseFormula('a + '.repeat(FORMULA_MAX_LENGTH) + 'b', vars);
    expect(!long.ok && long.code).toBe('too_long');

    const wide = parseFormula(
      Array<string>(FORMULA_MAX_NODES).fill('a').join('+'),
      vars
    );
    expect(!wide.ok && wide.code).toBe('too_many_nodes');

    const deep = parseFormula('('.repeat(100) + 'a' + ')'.repeat(100), vars);
    expect(deep.ok).toBe(false);
    const deepUnary = parseFormula('-'.repeat(200) + 'a', vars);
    expect(deepUnary.ok).toBe(false);
    const fits = parseFormula(Array<string>(30).fill('a').join('+'), vars);
    expect(fits.ok).toBe(true);
  });
});

describe('evaluateFormula', () => {
  it('uses the values it is given', () => {
    expect(run('protein / weight', { protein: 150, weight: 75 })).toBe(2);
    expect(run('calories - 500', { calories: 2400 })).toBe(1900);
  });

  it('is missing when any value it reads is missing', () => {
    expect(run('protein / weight', { protein: 150, weight: null })).toBeNull();
    expect(run('protein / weight', { protein: 150 })).toBeNull();
    expect(run('max(a, b)', { a: 3, b: null })).toBeNull();
  });

  it('is missing, not infinite or zero, where there is no answer', () => {
    expect(run('a / b', { a: 1, b: 0 })).toBeNull();
    expect(run('sqrt(a)', { a: -1 })).toBeNull();
    expect(run('ln(a)', { a: 0 })).toBeNull();
    expect(run('ln(a)', { a: -3 })).toBeNull();
    expect(run('exp(a)', { a: 1000 })).toBeNull();
    expect(run('a ^ b', { a: 10, b: 1000 })).toBeNull();
    expect(run('a * b', { a: 1e308, b: 10 })).toBeNull();
    expect(run('a', { a: Number.POSITIVE_INFINITY })).toBeNull();
  });

  it('only reads the names it uses', () => {
    expect(run('a + 1', { a: 1, b: null })).toBe(2);
  });
});
