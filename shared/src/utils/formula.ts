// A small arithmetic expression language for derived report series, such as
// `protein / weight` or `calories - expenditure`.
//
// It is parsed and evaluated here, never handed to `eval` or a general-purpose
// math library: the only things an expression can do are arithmetic on numbers and
// on the named series it is given, plus the fixed function list below. There is no
// property access, no assignment, no loop and no way to name anything else. The
// server only parses (to refuse a bad expression at save time); the apps evaluate.

export const FORMULA_MAX_LENGTH = 300;
export const FORMULA_MAX_NODES = 80;
const FORMULA_MAX_DEPTH = 24;

export type FormulaNode =
  | { type: 'num'; value: number }
  | { type: 'var'; name: string }
  | { type: 'neg'; arg: FormulaNode }
  | {
      type: 'bin';
      op: '+' | '-' | '*' | '/' | '^';
      left: FormulaNode;
      right: FormulaNode;
    }
  | { type: 'call'; fn: FormulaFunction; args: FormulaNode[] };

/** The functions an expression may call, with how many arguments each takes. */
export const FORMULA_FUNCTIONS = {
  abs: { min: 1, max: 1 },
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  sqrt: { min: 1, max: 1 },
  ln: { min: 1, max: 1 },
  exp: { min: 1, max: 1 },
  pow: { min: 2, max: 2 },
  min: { min: 2, max: 6 },
  max: { min: 2, max: 6 },
} as const;

export type FormulaFunction = keyof typeof FORMULA_FUNCTIONS;

export function isFormulaFunction(name: string): name is FormulaFunction {
  return Object.prototype.hasOwnProperty.call(FORMULA_FUNCTIONS, name);
}

/** Why an expression was refused; apps translate by code and fill in `params`. */
export type FormulaErrorCode =
  | 'empty'
  | 'too_long'
  | 'bad_number'
  | 'bad_char'
  | 'too_many_nodes'
  | 'too_deep'
  | 'unknown_function'
  | 'unknown_name'
  | 'wrong_arity'
  | 'missing_close_paren'
  | 'unexpected_end'
  | 'unexpected_token'
  | 'unreadable';

export interface FormulaErrorParams {
  /** The offending text: a name, number or symbol. */
  token?: string;
  /** A function or series name. */
  name?: string;
  /** What would have been accepted: function names, or the report's series ids. */
  allowed?: string;
  limit?: number;
  min?: number;
  max?: number;
}

export type FormulaParseResult =
  | {
      ok: true;
      ast: FormulaNode;
      /** Names the expression reads, in order of first use, each once. */
      variables: string[];
    }
  | {
      ok: false;
      /** Plain English, for API responses and as a fallback; apps show their own text for `code`. */
      error: string;
      code: FormulaErrorCode;
      params: FormulaErrorParams;
      /** 0-based character offset the problem was found at. */
      position: number;
    };

type Token =
  | { kind: 'num'; value: number; pos: number }
  | { kind: 'name'; value: string; pos: number }
  | {
      kind: 'op';
      value: '+' | '-' | '*' | '/' | '^' | '(' | ')' | ',';
      pos: number;
    }
  | { kind: 'end'; pos: number };

class FormulaSyntaxError extends Error {
  constructor(
    readonly code: FormulaErrorCode,
    message: string,
    readonly position: number,
    readonly params: FormulaErrorParams = {}
  ) {
    super(message);
  }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      while (i < source.length && /[0-9.]/.test(source[i]!)) i++;
      const text = source.slice(start, i);
      if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) {
        throw new FormulaSyntaxError(
          'bad_number',
          `"${text}" is not a number`,
          start,
          {
            token: text,
          }
        );
      }
      tokens.push({ kind: 'num', value: Number(text), pos: start });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[a-zA-Z0-9_]/.test(source[i]!)) i++;
      tokens.push({ kind: 'name', value: source.slice(start, i), pos: start });
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      tokens.push({
        kind: 'op',
        value: ch as '+' | '-' | '*' | '/' | '^' | '(' | ')' | ',',
        pos: i,
      });
      i++;
      continue;
    }
    throw new FormulaSyntaxError('bad_char', `"${ch}" is not allowed here`, i, {
      token: ch,
    });
  }
  tokens.push({ kind: 'end', pos: source.length });
  return tokens;
}

/**
 * Parses an expression. `allowedVariables` are the names it may read (the report's
 * other series); any other name is an error, as is any function not in
 * `FORMULA_FUNCTIONS`. Never throws.
 */
export function parseFormula(
  source: string,
  allowedVariables: ReadonlySet<string>
): FormulaParseResult {
  try {
    if (source.trim().length === 0) {
      throw new FormulaSyntaxError('empty', 'Enter a formula', 0);
    }
    if (source.length > FORMULA_MAX_LENGTH) {
      throw new FormulaSyntaxError(
        'too_long',
        `A formula can be at most ${FORMULA_MAX_LENGTH} characters`,
        FORMULA_MAX_LENGTH,
        { limit: FORMULA_MAX_LENGTH }
      );
    }
    const tokens = tokenize(source);
    let index = 0;
    let nodes = 0;
    const variables: string[] = [];

    const peek = () => tokens[index]!;
    const next = () => tokens[index++]!;
    const count = (pos: number) => {
      nodes++;
      if (nodes > FORMULA_MAX_NODES) {
        throw new FormulaSyntaxError(
          'too_many_nodes',
          'This formula is too long',
          pos,
          {
            limit: FORMULA_MAX_NODES,
          }
        );
      }
    };
    const expectOp = (value: ')' | ',') => {
      const token = next();
      if (token.kind !== 'op' || token.value !== value) {
        throw new FormulaSyntaxError(
          'missing_close_paren',
          value === ')' ? 'Expected a closing ")"' : 'Expected ","',
          token.pos
        );
      }
    };

    const parseExpression = (depth: number): FormulaNode => {
      if (depth > FORMULA_MAX_DEPTH) {
        throw new FormulaSyntaxError(
          'too_deep',
          'This formula is nested too deeply',
          peek().pos
        );
      }
      let left = parseTerm(depth + 1);
      for (;;) {
        const token = peek();
        if (
          token.kind === 'op' &&
          (token.value === '+' || token.value === '-')
        ) {
          next();
          const right = parseTerm(depth + 1);
          count(token.pos);
          left = { type: 'bin', op: token.value, left, right };
        } else {
          return left;
        }
      }
    };

    const parseTerm = (depth: number): FormulaNode => {
      let left = parseUnary(depth + 1);
      for (;;) {
        const token = peek();
        if (
          token.kind === 'op' &&
          (token.value === '*' || token.value === '/')
        ) {
          next();
          const right = parseUnary(depth + 1);
          count(token.pos);
          left = { type: 'bin', op: token.value, left, right };
        } else {
          return left;
        }
      }
    };

    // Unary minus binds looser than ^, as in mathematics: -2^2 is -4.
    const parseUnary = (depth: number): FormulaNode => {
      if (depth > FORMULA_MAX_DEPTH) {
        throw new FormulaSyntaxError(
          'too_deep',
          'This formula is nested too deeply',
          peek().pos
        );
      }
      const token = peek();
      if (token.kind === 'op' && (token.value === '-' || token.value === '+')) {
        next();
        const arg = parseUnary(depth + 1);
        if (token.value === '+') return arg;
        count(token.pos);
        return { type: 'neg', arg };
      }
      return parsePower(depth + 1);
    };

    const parsePower = (depth: number): FormulaNode => {
      const base = parsePrimary(depth + 1);
      const token = peek();
      if (token.kind === 'op' && token.value === '^') {
        next();
        const exponent = parseUnary(depth + 1);
        count(token.pos);
        return { type: 'bin', op: '^', left: base, right: exponent };
      }
      return base;
    };

    const parsePrimary = (depth: number): FormulaNode => {
      const token = next();
      if (token.kind === 'num') {
        count(token.pos);
        return { type: 'num', value: token.value };
      }
      if (token.kind === 'name') {
        const after = peek();
        if (after.kind === 'op' && after.value === '(') {
          if (!isFormulaFunction(token.value)) {
            throw new FormulaSyntaxError(
              'unknown_function',
              `"${token.value}" is not a function. You can use: ${Object.keys(FORMULA_FUNCTIONS).join(', ')}`,
              token.pos,
              {
                name: token.value,
                allowed: Object.keys(FORMULA_FUNCTIONS).join(', '),
              }
            );
          }
          next();
          const args: FormulaNode[] = [];
          const closing = peek();
          if (!(closing.kind === 'op' && closing.value === ')')) {
            for (;;) {
              args.push(parseExpression(depth + 1));
              const separator = peek();
              if (separator.kind === 'op' && separator.value === ',') {
                next();
                continue;
              }
              break;
            }
          }
          expectOp(')');
          const limits = FORMULA_FUNCTIONS[token.value];
          if (args.length < limits.min || args.length > limits.max) {
            throw new FormulaSyntaxError(
              'wrong_arity',
              limits.min === limits.max
                ? `${token.value} takes ${limits.min} value${limits.min === 1 ? '' : 's'}`
                : `${token.value} takes ${limits.min} to ${limits.max} values`,
              token.pos,
              { name: token.value, min: limits.min, max: limits.max }
            );
          }
          count(token.pos);
          return { type: 'call', fn: token.value, args };
        }
        if (!allowedVariables.has(token.value)) {
          throw new FormulaSyntaxError(
            'unknown_name',
            allowedVariables.size === 0
              ? `"${token.value}" is not one of your series`
              : `"${token.value}" is not one of your series. You can use: ${[...allowedVariables].join(', ')}`,
            token.pos,
            { name: token.value, allowed: [...allowedVariables].join(', ') }
          );
        }
        if (!variables.includes(token.value)) variables.push(token.value);
        count(token.pos);
        return { type: 'var', name: token.value };
      }
      if (token.kind === 'op' && token.value === '(') {
        const inner = parseExpression(depth + 1);
        expectOp(')');
        return inner;
      }
      throw new FormulaSyntaxError(
        token.kind === 'end' ? 'unexpected_end' : 'unexpected_token',
        token.kind === 'end'
          ? 'The formula ends too soon'
          : `Unexpected "${token.kind === 'op' ? token.value : ''}"`,
        token.pos,
        token.kind === 'op' ? { token: token.value } : {}
      );
    };

    const ast = parseExpression(0);
    const trailing = peek();
    if (trailing.kind !== 'end') {
      const text =
        trailing.kind === 'op' || trailing.kind === 'name'
          ? trailing.value
          : '';
      throw new FormulaSyntaxError(
        'unexpected_token',
        `Unexpected "${text}"`,
        trailing.pos,
        { token: text }
      );
    }
    return { ok: true, ast, variables };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) {
      return {
        ok: false,
        error: error.message,
        code: error.code,
        params: error.params,
        position: error.position,
      };
    }
    return {
      ok: false,
      error: 'This formula could not be read',
      code: 'unreadable',
      params: {},
      position: 0,
    };
  }
}

function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

/**
 * Evaluates a parsed formula. A variable that is missing (null or absent) makes the
 * result missing, and so does anything that has no sensible answer: dividing by zero,
 * the square root or logarithm of a number out of range, or an overflow. A day with
 * no answer is left out of a chart rather than drawn as zero.
 */
export function evaluateFormula(
  node: FormulaNode,
  variables: Readonly<Record<string, number | null | undefined>>
): number | null {
  switch (node.type) {
    case 'num':
      return node.value;
    case 'var': {
      const value = variables[node.name];
      return value === null || value === undefined ? null : finite(value);
    }
    case 'neg': {
      const value = evaluateFormula(node.arg, variables);
      return value === null ? null : -value;
    }
    case 'bin': {
      const left = evaluateFormula(node.left, variables);
      const right = evaluateFormula(node.right, variables);
      if (left === null || right === null) return null;
      switch (node.op) {
        case '+':
          return finite(left + right);
        case '-':
          return finite(left - right);
        case '*':
          return finite(left * right);
        case '/':
          return right === 0 ? null : finite(left / right);
        case '^':
          return finite(left ** right);
      }
      return null;
    }
    case 'call': {
      const args: number[] = [];
      for (const arg of node.args) {
        const value = evaluateFormula(arg, variables);
        if (value === null) return null;
        args.push(value);
      }
      const [a = 0, b] = args;
      switch (node.fn) {
        case 'abs':
          return Math.abs(a);
        case 'round': {
          const places = Math.min(6, Math.max(0, Math.trunc(b ?? 0)));
          const factor = 10 ** places;
          return finite(Math.round(a * factor) / factor);
        }
        case 'floor':
          return Math.floor(a);
        case 'ceil':
          return Math.ceil(a);
        case 'sqrt':
          return a < 0 ? null : finite(Math.sqrt(a));
        case 'ln':
          return a <= 0 ? null : finite(Math.log(a));
        case 'exp':
          return finite(Math.exp(a));
        case 'pow':
          return finite(a ** (b ?? 1));
        case 'min':
          return Math.min(...args);
        case 'max':
          return Math.max(...args);
      }
      return null;
    }
  }
}
