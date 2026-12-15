/** Keep internal underscores, including repeated ones, in client names. */
export function normalizeNamespace(value: string): string {
  const name = value.replace(/[^a-zA-Z0-9_]+/g, '_');
  let start = 0;
  let end = name.length;
  while (start < end && name[start] === '_') start++;
  while (end > start && name[end - 1] === '_') end--;
  return name.slice(start, end);
}
