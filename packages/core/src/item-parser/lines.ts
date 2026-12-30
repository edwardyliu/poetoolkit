/**
 * Line splitting shared by the item text parsers.
 *
 * @module
 */

/** Longer than any line of a real item. The parsers' patterns are slow on very long lines. */
const MAX_ITEM_LINE_LENGTH = 1000;

/**
 * Splits item text into trimmed lines with single spaces, and drops oversized lines. Item text can
 * come from a shared build, so a crafted line must not be able to stall a parser.
 *
 * @param rawText - Item text with any line endings.
 * @returns The lines, including empty ones.
 */
export function splitItemLines(rawText: string): string[] {
  return rawText
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length <= MAX_ITEM_LINE_LENGTH);
}
