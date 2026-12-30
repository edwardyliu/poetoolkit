/**
 * Line splitting and line formats shared by the item text parsers.
 *
 * @module
 */
import type { AffixType, ItemRequirements, ModOrigin } from '../types/item.js';

/** Longer than any line of a real item. The parsers' patterns are slow on very long lines. */
const MAX_ITEM_LINE_LENGTH = 1000;

/**
 * Removes the game's "You cannot use this item. Its stats will be ignored" line. The game puts it in
 * a section of its own above the item's name, so that section's divider goes too.
 */
function dropUnusableItemWarning(lines: string[]): string[] {
  const at = lines.findIndex((line) => line === '--------' || line.startsWith('You cannot use this item'));
  if (at < 0 || lines[at] === '--------') return lines;
  const header = lines.slice(0, at);
  const rest = lines.slice(at + 1);
  const hasName = header.some((line) => line && !/^(?:Item Class|Rarity):/.test(line));
  return [...header, ...(rest[0] === '--------' && !hasName ? rest.slice(1) : rest)];
}

/**
 * Splits item text into trimmed lines with single spaces, and drops oversized lines and the warning
 * for an item the character cannot use. Item text can come from a shared build, so a crafted line
 * must not be able to stall a parser.
 *
 * @param rawText - Item text with any line endings.
 * @returns The lines, including empty ones.
 */
export function splitItemLines(rawText: string): string[] {
  return dropUnusableItemWarning(
    rawText
      .split(/\r\n|\r|\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length <= MAX_ITEM_LINE_LENGTH),
  );
}

/** Quality line. A catalyst adds the modifiers it improves: `Quality (Life Modifiers): +20%`. */
export const QUALITY_LINE_RE = /^Quality(?: \([^)]*\))?:/;

const ADVANCED_MOD_HEADER_RE =
  /^\{ ?((?:[A-Za-z]+ )*?)(Modifier|Enhancement)(?: ?"([^"]*)")?(?: ?\(Tier: ?(\d+)\))?(?: ?\([^()]*\))?(?: ?[—–-] ?(.+?))? ?\}$/i;

/** Contents of a `{ Prefix Modifier "Hale" (Tier: 3) — Life }` line of a `Ctrl+Alt+C` copy. */
export interface AdvancedModHeader {
  /** Affix slot; `unknown` for a header that names none, such as `Unique Modifier`. */
  affixType: AffixType;
  /** Origin named by the header, when it is fractured, desecrated, or crafted. */
  origin?: ModOrigin;
  /** Affix name in quotes. */
  affixName?: string;
  /** Affix tier. */
  tier?: number;
  /** Mod tags after the dash. */
  tags: string[];
}

function affixTypeFromWords(words: string): AffixType {
  if (words.includes('prefix')) return 'prefix';
  if (words.includes('suffix')) return 'suffix';
  if (words.includes('implicit')) return 'implicit';
  if (words.includes('enchant')) return 'enchant';
  if (words.includes('rune')) return 'rune';
  return 'unknown';
}

/**
 * Parses the modifier header line of an advanced copy.
 *
 * @param line - One line from {@link splitItemLines}.
 * @returns The header, or `null` when the line is not one.
 */
export function parseAdvancedModHeader(line: string): AdvancedModHeader | null {
  const match = line.match(ADVANCED_MOD_HEADER_RE);
  if (!match) return null;
  const words = match[1].toLowerCase();
  return {
    affixType: match[2].toLowerCase() === 'enhancement' ? 'enchant' : affixTypeFromWords(words),
    origin: (['fractured', 'desecrated', 'crafted'] as const).find((o) => words.includes(o)),
    affixName: match[3]?.trim() || undefined,
    tier: match[4] ? Number(match[4]) : undefined,
    tags: (match[5] ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  };
}

/**
 * Parses a one-line requirement such as `Requires: Level 65, 160 (unmet) Dex`.
 *
 * @param line - One line from {@link splitItemLines}.
 * @returns The requirements, or `null` when the line is not a `Requires` line.
 */
export function parseRequiresLine(line: string): ItemRequirements | null {
  if (!/^Requires:? /.test(line)) return null;
  const out: ItemRequirements = {};
  const level = line.match(/Level (\d+)/i);
  if (level) out.level = Number(level[1]);
  for (const [, value, attribute] of line.matchAll(/(?<!\d)(\d+) (?:\([a-z]*\) )?(Str|Dex|Int)/gi)) {
    out[attribute.toLowerCase() as 'str' | 'dex' | 'int'] = Number(value);
  }
  return out;
}
