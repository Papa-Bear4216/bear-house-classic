const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/**
 * Collapse horizontal whitespace and trim without stripping newlines, so
 * multi-line claims are still caught by validation before normalization.
 */
export function normalizeClaim(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
