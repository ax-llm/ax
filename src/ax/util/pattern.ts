// Skip escaped backslashes so literal text does not change matching semantics.
const unicodePropertyEscape = /(?:^|[^\\])(?:\\\\)*\\[pP]\{/;

/**
 * Enable Unicode mode for property escapes such as `\p{L}`. Preserve
 * flagless matching for other patterns and for legacy syntax that cannot
 * compile in Unicode mode.
 */
export function compilePattern(pattern: string): RegExp {
  if (!unicodePropertyEscape.test(pattern)) return new RegExp(pattern);

  try {
    return new RegExp(pattern, 'u');
  } catch {
    return new RegExp(pattern);
  }
}
