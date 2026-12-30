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

/** Divider the game puts between the sections of an item. */
export const SECTION_DIVIDER = '--------';

/** Status line of a corrupted item. An item can be corrupted a second time. */
export const CORRUPTED_LINE_RE = /^(?:Twice )?Corrupted$/i;

/** Status line of a sanctified item, which can no longer be modified but is not corrupted. */
export const SANCTIFIED_LINE_RE = /^Sanctified$/i;

/** Elemental damage line of a weapon. */
export const ELEMENTAL_DAMAGE_RE = /^(?:Elemental|Fire|Cold|Lightning) Damage:/;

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

/**
 * Tells whether a section holds properties, requirements or a status instead of modifiers or text.
 *
 * @param lines - Non-empty lines of one section.
 */
export function isMetadataOnlySection(lines: string[]): boolean {
  if (lines.length === 0) return true;
  const first = lines[0];
  return (
    first.startsWith('Item Class:') ||
    first.startsWith('Requirements:') ||
    parseRequiresLine(first) !== null ||
    first.startsWith('Sockets:') ||
    first.startsWith('Item Level:') ||
    first.startsWith('Area Level:') ||
    first.startsWith('Stack Size:') ||
    first.startsWith('Gem Level:') ||
    first.startsWith('Level:') ||
    QUALITY_LINE_RE.test(first) ||
    first.startsWith('Armour:') ||
    first.startsWith('Evasion Rating:') ||
    first.startsWith('Energy Shield:') ||
    first.startsWith('Block chance:') ||
    first.startsWith('Spirit:') ||
    first.startsWith('Physical Damage:') ||
    ELEMENTAL_DAMAGE_RE.test(first) ||
    first.startsWith('Chaos Damage:') ||
    first.startsWith('Critical Hit Chance:') ||
    first.startsWith('Attacks per Second:') ||
    first.startsWith('Waystone Tier:') ||
    first.startsWith('Waystone Drop Chance:') ||
    first.startsWith('Place into ') ||
    first.startsWith('Right click ') ||
    first.startsWith('Shift click ') ||
    first.startsWith('Can be used ') ||
    first.startsWith('Used automatically when ') ||
    CORRUPTED_LINE_RE.test(first) ||
    SANCTIFIED_LINE_RE.test(first) ||
    first === 'Mirrored' ||
    first === 'Unidentified' ||
    first.startsWith('Note:')
  );
}

/**
 * Finds the flavour text of a Unique: its last section before `Corrupted`, `Note:` and the like,
 * when that section has no numbers, modifier headers or modifier tags.
 *
 * @param sections - Non-empty lines of each section of a Unique, starting with its name.
 * @returns Index of the section, or `-1` when the last one looks like modifiers.
 */
export function findFlavourTextSection(sections: string[][]): number {
  let last = sections.length - 1;
  while (last > 0 && isMetadataOnlySection(sections[last])) last -= 1;
  if (last <= 0) return -1;
  const hasModifier = sections[last].some(
    (line) =>
      parseAdvancedModHeader(line) !== null ||
      /\d/.test(line) ||
      /\((implicit|enchant|rune|fractured|desecrated|crafted)\)/i.test(line),
  );
  return hasModifier ? -1 : last;
}
