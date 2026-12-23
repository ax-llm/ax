/**
 * Compile a JSON Schema `pattern`. The specification asks for the `u` flag:
 * without it `\p{L}` means the letters "p{L}". A pattern that Unicode mode
 * refuses, such as `[\w-.]`, keeps its earlier meaning.
 */
export function compilePattern(pattern: string): RegExp {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    return new RegExp(pattern);
  }
}
