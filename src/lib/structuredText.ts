/** Extract the outer JSON delimiters from model text without backtracking. */
export function extractJson(text: string, opening: '[' | '{'): string | null {
  const closing = opening === '[' ? ']' : '}';
  const start = text.indexOf(opening);
  const end = text.lastIndexOf(closing);
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}
