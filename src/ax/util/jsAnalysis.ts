function isIdentifierChar(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9_$]/.test(ch);
}

// Track input tokens separately from the blanked output: a removed literal still
// ends an expression. This lightweight scanner is not a JavaScript parser; after
// ambiguous closing braces/parentheses it conservatively keeps `/` as code.
const REGEX_PRECEDING_PUNCTUATION = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
  '/',
]);
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'new',
  'delete',
  'void',
  'case',
  'do',
  'else',
  'throw',
]);

// Contextual words (of/yield/await) can also be identifiers. Without parsing
// their enclosing grammar, do not use them as evidence for a regex opener.
const JS_UNICODE_ESCAPE = /\\u(?:[\da-fA-F]{4}|\{[\da-fA-F]+\})/y;

function readJsIdentifier(code: string, start: number): string {
  let end = start;
  while (end < code.length) {
    const ch = code[end]!;
    const asciiIdentifier =
      end === start ? isIdentifierStart(ch) : isIdentifierChar(ch);
    // Keep non-ASCII names together without requiring Unicode property tables
    // from embedded JS engines. Non-whitespace non-ASCII input is conservatively
    // treated as a name here; validating JavaScript remains the runtime's job.
    if (asciiIdentifier || (ch.charCodeAt(0) > 127 && !/\s/.test(ch))) {
      end++;
      continue;
    }
    if (ch === '\\') {
      JS_UNICODE_ESCAPE.lastIndex = end;
      const unicodeEscape = JS_UNICODE_ESCAPE.exec(code)?.[0];
      if (unicodeEscape) {
        end += unicodeEscape.length;
        continue;
      }
    }
    break;
  }
  return code.slice(start, end);
}

function isLineTerminator(ch: string | undefined): boolean {
  return ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029';
}

/** Find a single-line regex terminator, respecting escapes and character classes.
 * Call only when the preceding token allows a new expression. */
function findRegexEnd(code: string, start: number): number {
  let inCharacterClass = false;
  for (let i = start + 1; i < code.length; i++) {
    const ch = code[i] ?? '';
    if (isLineTerminator(ch)) {
      return -1;
    }
    if (ch === '\\') {
      if (isLineTerminator(code[i + 1])) return -1;
      i++;
      continue;
    }
    if (inCharacterClass) {
      if (ch === ']') {
        inCharacterClass = false;
      }
      continue;
    }
    if (ch === '[') {
      inCharacterClass = true;
      continue;
    }
    if (ch === '/') {
      let end = i + 1;
      while (end < code.length && /[a-z]/i.test(code[end] ?? '')) {
        end++;
      }
      return end;
    }
  }
  return -1;
}

function isIdentifierStart(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z_$]/.test(ch);
}

export function stripJsStringsAndComments(code: string): string {
  let out = '';
  let i = 0;
  let state:
    | 'normal'
    | 'single'
    | 'double'
    | 'template'
    | 'lineComment'
    | 'blockComment' = 'normal';
  let escaped = false;
  let expressionAllowed = true;
  let previousToken = '';

  while (i < code.length) {
    const ch = code[i] ?? '';
    const next = code[i + 1] ?? '';

    if (state === 'lineComment') {
      if (ch === '\n') {
        out += '\n';
        state = 'normal';
      } else {
        out += ' ';
      }
      i++;
      continue;
    }

    if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        out += '  ';
        i += 2;
        state = 'normal';
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }

    if (state === 'single' || state === 'double' || state === 'template') {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (escaped) {
        out += ch === '\n' ? '\n' : ' ';
        escaped = false;
        i++;
        continue;
      }
      if (ch === '\\') {
        out += ' ';
        escaped = true;
        i++;
        continue;
      }
      if (ch === quote) {
        out += ' ';
        state = 'normal';
        i++;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      state = 'lineComment';
      continue;
    }

    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      state = 'blockComment';
      continue;
    }

    // A regular expression literal is not code: `/['"]/` used to open a string at its quote and
    // blank every line after it, hiding the calls the callers of this function look for.
    if (ch === '/' && expressionAllowed) {
      const end = findRegexEnd(code, i);
      if (end !== -1) {
        out += ' '.repeat(end - i);
        i = end;
        expressionAllowed = false;
        previousToken = 'value';
        continue;
      }
    }

    if (ch === "'") {
      out += ' ';
      i++;
      state = 'single';
      expressionAllowed = false;
      previousToken = 'value';
      continue;
    }

    if (ch === '"') {
      out += ' ';
      i++;
      state = 'double';
      expressionAllowed = false;
      previousToken = 'value';
      continue;
    }

    if (ch === '`') {
      out += ' ';
      i++;
      state = 'template';
      expressionAllowed = false;
      previousToken = 'value';
      continue;
    }

    if (/\s/u.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    const identifier = readJsIdentifier(code, i);
    if (identifier) {
      expressionAllowed =
        previousToken !== '.' && REGEX_PRECEDING_KEYWORDS.has(identifier);
      previousToken = identifier;
      out += identifier;
      i += identifier.length;
      continue;
    }

    if ((ch === '+' || ch === '-') && next === ch) {
      // Prefix updates still expect an operand; postfix updates end a value.
      // Neither changes the expression state that preceded the update token.
      previousToken = ch + next;
      out += previousToken;
      i += 2;
      continue;
    }
    if (code.startsWith('...', i)) {
      expressionAllowed = true;
      previousToken = '...';
      out += previousToken;
      i += 3;
      continue;
    }
    if (ch === '?' && next === '.') {
      expressionAllowed = false;
      previousToken = '.';
      out += '?.';
      i += 2;
      continue;
    }

    expressionAllowed = REGEX_PRECEDING_PUNCTUATION.has(ch);
    // Private property names can be keyword-shaped, just like dot properties.
    // 35 is #; a quoted hash would end the generated Rust raw string.
    previousToken = ch.charCodeAt(0) === 35 ? '.' : ch;
    out += ch;
    i++;
  }

  return out;
}

/**
 * Also serialized into the JS worker. Keep this scanner self-contained.
 * The optional map records where each hoisted var first finishes initializing.
 */
export function extractTopLevelDeclaredNames(
  code: string,
  varEnds?: Map<string, number>
): string[] {
  function isIdentifierChar(ch: string | undefined): boolean {
    return !!ch && /[A-Za-z0-9_$]/.test(ch);
  }
  const names: string[] = [];
  const len = code.length;
  let i = 0;
  let braceDepth = 0;

  const skipString = (quote: string): void => {
    i++;
    if (quote === '`') {
      let templateDepth = 0;
      while (i < len) {
        const ch = code[i]!;
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (templateDepth > 0) {
          if (ch === '{') {
            templateDepth++;
          } else if (ch === '}') {
            templateDepth--;
          }
          i++;
          continue;
        }
        if (ch === '$' && i + 1 < len && code[i + 1] === '{') {
          templateDepth++;
          i += 2;
          continue;
        }
        if (ch === '`') {
          i++;
          return;
        }
        i++;
      }
      return;
    }

    while (i < len) {
      const ch = code[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        i++;
        return;
      }
      i++;
    }
  };

  const skipLineComment = (): void => {
    i += 2;
    while (i < len && code[i] !== '\n') {
      i++;
    }
  };

  const skipBlockComment = (): void => {
    i += 2;
    while (i < len) {
      if (code[i] === '*' && i + 1 < len && code[i + 1] === '/') {
        i += 2;
        return;
      }
      i++;
    }
  };

  const readWord = (): string => {
    const start = i;
    while (i < len && isIdentifierChar(code[i])) {
      i++;
    }
    return code.slice(start, i);
  };

  const skipWhitespace = (): boolean => {
    const start = i;
    while (i < len) {
      const ch = code[i]!;
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
        continue;
      }
      if (ch === '/' && i + 1 < len) {
        if (code[i + 1] === '/') {
          skipLineComment();
          continue;
        }
        if (code[i + 1] === '*') {
          skipBlockComment();
          continue;
        }
      }
      break;
    }
    return i > start;
  };

  const extractDestructuredNames = (close: string): void => {
    let depth = 1;
    while (i < len && depth > 0) {
      skipWhitespace();
      if (i >= len) return;
      const ch = code[i]!;
      if (ch === close) {
        depth--;
        i++;
        continue;
      }
      if (ch === '{' || ch === '[') {
        const nestedClose = ch === '{' ? '}' : ']';
        i++;
        extractDestructuredNames(nestedClose);
        continue;
      }
      if (
        ch === '.' &&
        i + 2 < len &&
        code[i + 1] === '.' &&
        code[i + 2] === '.'
      ) {
        i += 3;
        skipWhitespace();
        if (i < len && isIdentifierChar(code[i])) {
          const name = readWord();
          if (name) names.push(name);
        }
        continue;
      }
      if (ch === ',') {
        i++;
        continue;
      }
      if (ch === '=') {
        i++;
        let eqDepth = 0;
        while (i < len) {
          const current = code[i]!;
          if (current === "'" || current === '"' || current === '`') {
            skipString(current);
            continue;
          }
          if (current === '(' || current === '[' || current === '{') {
            eqDepth++;
            i++;
            continue;
          }
          if (current === ')' || current === ']' || current === '}') {
            if (eqDepth > 0) {
              eqDepth--;
              i++;
              continue;
            }
            break;
          }
          if (current === ',' && eqDepth === 0) {
            break;
          }
          i++;
        }
        continue;
      }
      if (isIdentifierChar(ch)) {
        const word = readWord();
        skipWhitespace();
        if (i < len && code[i] === ':') {
          i++;
          skipWhitespace();
          if (i < len) {
            const current = code[i]!;
            if (current === '{' || current === '[') {
              const nestedClose = current === '{' ? '}' : ']';
              i++;
              extractDestructuredNames(nestedClose);
            } else if (isIdentifierChar(current)) {
              const renamed = readWord();
              if (renamed) names.push(renamed);
            }
          }
        } else if (word) {
          names.push(word);
        }
        continue;
      }
      i++;
    }
  };

  // Skip a declaration initializer or one balanced expression/body. Only
  // an outer comma continues a declaration list.
  const skipExpression = (group = false): boolean => {
    let depth = 0;
    while (i < len) {
      const ch = code[i]!;
      if (ch === "'" || ch === '"' || ch === '`') {
        skipString(ch);
        continue;
      }
      if (ch === '/' && i + 1 < len) {
        if (code[i + 1] === '/') {
          skipLineComment();
          continue;
        }
        if (code[i + 1] === '*') {
          skipBlockComment();
          continue;
        }
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        depth++;
        i++;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        if (depth > 0) {
          depth--;
          i++;
          if (group && depth === 0) return false;
          continue;
        }
        return false;
      }
      if (ch === ',' && depth === 0) {
        i++;
        return true;
      }
      if (ch === ';' && depth === 0) {
        i++;
        return false;
      }
      if (ch === '\n' && depth === 0) {
        const savedIndex = i;
        i++;
        skipWhitespace();
        if (i < len && code[i] === ',') {
          i++;
          return true;
        }
        i = savedIndex;
        return false;
      }
      i++;
    }
    return false;
  };

  const extractBindings = (hoisted: boolean): void => {
    while (i < len) {
      skipWhitespace();
      const ch = code[i];
      const start = names.length;
      if (ch === '{' || ch === '[') {
        i++;
        extractDestructuredNames(ch === '{' ? '}' : ']');
      } else if (isIdentifierChar(ch)) {
        names.push(readWord());
      } else {
        return;
      }
      const more = skipExpression();
      if (hoisted && varEnds) {
        for (let index = start; index < names.length; index++) {
          const name = names[index]!;
          if (!varEnds.has(name)) varEnds.set(name, i);
        }
      }
      if (!more) return;
    }
  };

  const isStatementBoundary = (pos: number): boolean => {
    if (pos === 0) return true;
    let j = pos - 1;
    while (j >= 0) {
      const ch = code[j]!;
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        j--;
        continue;
      }
      return ch === '\n' || ch === ';' || ch === '{' || ch === '}';
    }
    return true;
  };

  while (i < len) {
    const ch = code[i]!;

    if (ch === "'" || ch === '"' || ch === '`') {
      skipString(ch);
      continue;
    }

    if (ch === '/' && i + 1 < len) {
      if (code[i + 1] === '/') {
        skipLineComment();
        continue;
      }
      if (code[i + 1] === '*') {
        skipBlockComment();
        continue;
      }
    }

    // A var in a statement block belongs to the surrounding turn. Skip
    // other bodies (functions, methods, classes) and parenthesized expressions
    // as a unit so their private bindings never become session variables.
    if (ch === '(' || ch === '[' || ch === '{') {
      skipExpression(true);
      continue;
    }
    if (ch === '}') {
      braceDepth--;
      i++;
      continue;
    }
    if (isIdentifierChar(ch)) {
      const wordStart = i;
      const word = readWord();
      if (/^(if|else|while|for|do|switch|try|catch|finally)$/.test(word)) {
        skipWhitespace();
        if (code[i] === '(') {
          skipExpression(true);
          skipWhitespace();
        }
        if (code[i] === '{') {
          braceDepth++;
          i++;
        }
      } else if (
        (word === 'var' ||
          (braceDepth === 0 && (word === 'let' || word === 'const'))) &&
        i < len &&
        (code[i] === ' ' || code[i] === '\t' || code[i] === '\n') &&
        isStatementBoundary(wordStart)
      ) {
        extractBindings(word === 'var');
      }
      continue;
    }

    i++;
  }

  return [...new Set(names)];
}

export function extractTopLevelDurableWriteTargets(code: string): string[] {
  const names = new Set<string>(extractTopLevelDeclaredNames(code));
  const sanitized = stripJsStringsAndComments(code);
  const len = sanitized.length;
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;

  const skipWhitespace = (index: number): number => {
    let current = index;
    while (current < len && /\s/.test(sanitized[current] ?? '')) {
      current++;
    }
    return current;
  };

  const previousNonWhitespaceIndex = (index: number): number => {
    let current = index;
    while (current >= 0 && /\s/.test(sanitized[current] ?? '')) {
      current--;
    }
    return current;
  };

  const isAssignmentOperatorAt = (index: number): boolean => {
    const threeChars = sanitized.slice(index, index + 3);
    const twoChars = sanitized.slice(index, index + 2);

    if (threeChars === '===' || twoChars === '==' || twoChars === '=>') {
      return false;
    }

    return (
      sanitized[index] === '=' ||
      [
        '+=',
        '-=',
        '*=',
        '/=',
        '%=',
        '&=',
        '|=',
        '^=',
        '&&=',
        '||=',
        '??=',
        '**=',
        '<<=',
        '>>=',
        '>>>=',
      ].some((op) => sanitized.startsWith(op, index))
    );
  };

  const readWord = (start: number): { word: string; nextIndex: number } => {
    let nextIndex = start;
    while (nextIndex < len && isIdentifierChar(sanitized[nextIndex])) {
      nextIndex++;
    }
    return { word: sanitized.slice(start, nextIndex), nextIndex };
  };

  const addIfBareAssignment = (word: string, start: number, end: number) => {
    const prevIndex = previousNonWhitespaceIndex(start - 1);
    const prev = prevIndex >= 0 ? sanitized[prevIndex] : undefined;
    const nextIndex = skipWhitespace(end);
    const isMemberAccess = prev === '.' || prev === '?';
    if (isMemberAccess) {
      return;
    }

    const hasPrefixUpdate =
      sanitized.slice(Math.max(0, start - 2), start) === '++' ||
      sanitized.slice(Math.max(0, start - 2), start) === '--';
    const hasSuffixUpdate =
      sanitized.startsWith('++', nextIndex) ||
      sanitized.startsWith('--', nextIndex);

    if (
      hasPrefixUpdate ||
      hasSuffixUpdate ||
      isAssignmentOperatorAt(nextIndex)
    ) {
      names.add(word);
    }
  };

  const addIfGlobalAssignment = (start: number, end: number) => {
    const dotIndex = skipWhitespace(end);
    if (sanitized[dotIndex] !== '.') {
      return;
    }

    const nameStart = skipWhitespace(dotIndex + 1);
    if (!isIdentifierStart(sanitized[nameStart])) {
      return;
    }

    const { word: propertyName, nextIndex } = readWord(nameStart);
    const operatorIndex = skipWhitespace(nextIndex);
    const hasPrefixUpdate =
      sanitized.slice(Math.max(0, start - 2), start) === '++' ||
      sanitized.slice(Math.max(0, start - 2), start) === '--';
    const hasSuffixUpdate =
      sanitized.startsWith('++', operatorIndex) ||
      sanitized.startsWith('--', operatorIndex);

    if (
      propertyName &&
      (hasPrefixUpdate ||
        hasSuffixUpdate ||
        isAssignmentOperatorAt(operatorIndex))
    ) {
      names.add(propertyName);
    }
  };

  while (i < len) {
    const ch = sanitized[i]!;

    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth--;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth--;
      i++;
      continue;
    }

    if (braceDepth === 0 && parenDepth === 0 && isIdentifierStart(ch)) {
      const start = i;
      const { word, nextIndex } = readWord(i);
      i = nextIndex;

      if (!word) {
        continue;
      }
      if (word === 'globalThis') {
        addIfGlobalAssignment(start, nextIndex);
        continue;
      }
      addIfBareAssignment(word, start, nextIndex);
      continue;
    }

    i++;
  }

  return [...names];
}

const JS_KEYWORDS = new Set([
  'var',
  'let',
  'const',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'delete',
  'typeof',
  'void',
  'in',
  'of',
  'instanceof',
  'this',
  'class',
  'extends',
  'super',
  'import',
  'export',
  'default',
  'from',
  'as',
  'async',
  'await',
  'yield',
  'true',
  'false',
  'null',
  'undefined',
  'console',
  'log',
]);

/**
 * Extracts all identifiers referenced in code (approximate).
 * Filters out JavaScript keywords.
 */
export function extractReferencedIdentifiers(code: string): Set<string> {
  const sanitized = stripJsStringsAndComments(code);
  const identRegex = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
  const ids = new Set<string>();
  let match: RegExpExecArray | null = identRegex.exec(sanitized);
  while (match !== null) {
    if (match[1] && !JS_KEYWORDS.has(match[1])) {
      ids.add(match[1]);
    }
    match = identRegex.exec(sanitized);
  }
  return ids;
}

/**
 * Extracts identifiers that are read from earlier runtime state.
 * Current-turn top-level declarations are excluded so replacements like
 * `const data = ...` do not look like reads of a prior `data`.
 */
export function extractReadIdentifiers(code: string): Set<string> {
  // Mask assignment targets without shifting initializer offsets. A persisted
  // var can read its old value until its initializer completes.
  const varEnds = new Map<string, number>();
  const declared = new Set(extractTopLevelDeclaredNames(code, varEnds));
  const source = stripJsStringsAndComments(code).replace(
    /(^|[;{},\n])\s*(?:(?:const|let|var)\s+|globalThis\.)?[a-zA-Z_$][\w$]*\s*=(?!=|>)/g,
    (target) => ' '.repeat(target.length)
  );
  const reads = new Set<string>();
  const identifiers = /\b[a-zA-Z_$][\w$]*\b/g;
  for (
    let match = identifiers.exec(source);
    match;
    match = identifiers.exec(source)
  ) {
    const name = match[0];
    if (JS_KEYWORDS.has(name)) continue;
    if (declared.has(name) && match.index >= (varEnds.get(name) ?? 0)) continue;
    reads.add(name);
  }
  return reads;
}

export function extractDirectQualifiedCallableUsages(code: string): string[] {
  const sanitized = stripJsStringsAndComments(code);
  const usages = new Set<string>();
  const callPattern =
    /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
  let match = callPattern.exec(sanitized);

  while (match) {
    const namespace = match[1];
    const name = match[2];
    if (namespace && name) {
      usages.add(`${namespace}.${name}`);
    }
    match = callPattern.exec(sanitized);
  }

  return [...usages];
}
