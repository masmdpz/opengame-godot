// OpenUI Lang subset validator (thesysdev/openui, MIT — design reference
// only; no upstream code is copied or bundled).
//
// The OASIS backend renders generative UI from OpenUI Lang assignments
// (`root = Card([...])` with allowlisted components). OpenGame generates
// the same shape for Maker preview UI cards (HUD/menu summary), so this
// module validates that subset for real before a card is shipped in a
// preview package: a small tokenizer + recursive-descent parser over
// assignments of literals, arrays, objects, identifiers, and component
// calls. Anything outside the allowlist (unknown components, function
// values, operators, template strings, trailing garbage) is rejected
// with a position, never silently passed.
//
// This is a validator for the subset OpenGame/OASIS emit, not the full
// OpenUI renderer (@openuidev/browser-bundle stays host-side).

/** Components allowed in OpenGame/OASIS OpenUI cards. */
export const OPENUI_ALLOWED_COMPONENTS = new Set([
  'Card', 'CardHeader', 'CardContent', 'Text', 'Heading', 'Badge',
  'List', 'ListItem', 'Button', 'Image', 'Video', 'Progress',
  'Row', 'Column', 'Divider', 'Stat', 'Tag',
]);

export type OpenUiValidation =
  | { ok: true; components: string[]; assignments: string[] }
  | { ok: false; error: string; position: number };

type Token =
  | { kind: 'ident'; value: string; pos: number }
  | { kind: 'string'; value: string; pos: number }
  | { kind: 'number'; value: number; pos: number }
  | { kind: 'punct'; value: string; pos: number };

function tokenize(source: string): Token[] | { error: string; position: number } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i += 1; continue; }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if ('=()[]{},:;'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const start = i;
      i += 1;
      let value = '';
      let closed = false;
      while (i < source.length) {
        const c = source[i];
        if (c === '\\') {
          const next = source[i + 1];
          if (next === undefined) break;
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
          continue;
        }
        if (c === ch) { closed = true; i += 1; break; }
        if (c === '\n') break;
        value += c;
        i += 1;
      }
      if (!closed) return { error: 'unterminated string literal', position: start };
      tokens.push({ kind: 'string', value, pos: start });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const match = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(i));
      if (!match) return { error: 'malformed number', position: i };
      tokens.push({ kind: 'number', value: Number(match[0]), pos: i });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(i))!;
      tokens.push({ kind: 'ident', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    return { error: `unexpected character ${JSON.stringify(ch)}`, position: i };
  }
  return tokens;
}

/**
 * Validate an OpenUI Lang document in the OpenGame/OASIS subset:
 * one or more `name = expression` assignments, exactly one `root`
 * assignment whose value is a `Card(...)` call, component calls only
 * from OPENUI_ALLOWED_COMPONENTS, and literal/array/object/identifier
 * arguments only (no operators, member access, or function values).
 */
export function validateOpenUiLang(source: unknown): OpenUiValidation {
  if (typeof source !== 'string' || !source.trim()) {
    return { ok: false, error: 'OpenUI Lang source must be a non-empty string', position: 0 };
  }
  const tokenized = tokenize(source);
  if (!Array.isArray(tokenized)) return { ok: false, ...tokenized };
  const tokens = tokenized;
  let cursor = 0;
  const components: string[] = [];
  const assignments: string[] = [];
  const peek = () => tokens[cursor];
  const fail = (error: string, pos?: number): OpenUiValidation => ({
    ok: false, error, position: pos ?? peek()?.pos ?? source.length,
  });

  // Expression parser: returns an error string or null. Depth-capped so
  // hostile nesting cannot exhaust the stack.
  const parseExpression = (depth: number): string | null => {
    if (depth > 32) return 'expression nesting too deep';
    const token = peek();
    if (!token) return 'unexpected end of input';
    if (token.kind === 'string' || token.kind === 'number') { cursor += 1; return null; }
    if (token.kind === 'punct' && token.value === '[') {
      cursor += 1;
      if (peek()?.kind === 'punct' && peek()?.value === ']') { cursor += 1; return null; }
      for (;;) {
        const error = parseExpression(depth + 1);
        if (error) return error;
        const next = peek();
        if (next?.kind === 'punct' && next.value === ',') {
          cursor += 1;
          if (peek()?.kind === 'punct' && peek()?.value === ']') { cursor += 1; return null; }
          continue;
        }
        if (next?.kind === 'punct' && next.value === ']') { cursor += 1; return null; }
        return 'expected , or ] in array';
      }
    }
    if (token.kind === 'punct' && token.value === '{') {
      cursor += 1;
      if (peek()?.kind === 'punct' && peek()?.value === '}') { cursor += 1; return null; }
      for (;;) {
        const key = peek();
        if (!key || (key.kind !== 'ident' && key.kind !== 'string')) return 'object keys must be identifiers or strings';
        cursor += 1;
        const colon = peek();
        if (!(colon?.kind === 'punct' && colon.value === ':')) return 'expected : in object';
        cursor += 1;
        const error = parseExpression(depth + 1);
        if (error) return error;
        const next = peek();
        if (next?.kind === 'punct' && next.value === ',') { cursor += 1; continue; }
        if (next?.kind === 'punct' && next.value === '}') { cursor += 1; return null; }
        return 'expected , or } in object';
      }
    }
    if (token.kind === 'ident') {
      cursor += 1;
      if (token.value === 'true' || token.value === 'false' || token.value === 'null') return null;
      const next = peek();
      if (next?.kind === 'punct' && next.value === '(') {
        // Component call: allowlist only.
        if (!OPENUI_ALLOWED_COMPONENTS.has(token.value)) {
          return `component ${token.value} is not in the OpenUI allowlist`;
        }
        components.push(token.value);
        cursor += 1;
        if (peek()?.kind === 'punct' && peek()?.value === ')') { cursor += 1; return null; }
        for (;;) {
          const error = parseExpression(depth + 1);
          if (error) return error;
          const sep = peek();
          if (sep?.kind === 'punct' && sep.value === ',') { cursor += 1; continue; }
          if (sep?.kind === 'punct' && sep.value === ')') { cursor += 1; return null; }
          return `expected , or ) in ${token.value}(...) call`;
        }
      }
      // Bare identifier: must reference an earlier assignment.
      if (!assignments.includes(token.value)) {
        return `identifier ${token.value} is not defined by an earlier assignment`;
      }
      return null;
    }
    return `unexpected token ${JSON.stringify(token.value)}`;
  };

  let rootSeen = false;
  while (cursor < tokens.length) {
    const name = peek();
    if (!name || name.kind !== 'ident') return fail('expected an assignment name');
    cursor += 1;
    const equals = peek();
    if (!(equals?.kind === 'punct' && equals.value === '=')) {
      return fail(`expected = after ${name.value}`);
    }
    cursor += 1;
    if (name.value === 'root') {
      if (rootSeen) return fail('duplicate root assignment', name.pos);
      rootSeen = true;
      const value = peek();
      if (!(value?.kind === 'ident' && value.value === 'Card')) {
        return fail('root must be a Card([...]) call', value?.pos);
      }
    }
    const error = parseExpression(0);
    if (error) return fail(error);
    assignments.push(name.value);
    const semi = peek();
    if (semi?.kind === 'punct' && semi.value === ';') cursor += 1;
  }
  if (!rootSeen) return fail('missing root = Card([...]) assignment', 0);
  return { ok: true, components: [...new Set(components)], assignments };
}

/** Escape a string for inclusion in generated OpenUI Lang. */
export function openUiString(value: string): string {
  return JSON.stringify(value.slice(0, 500));
}
