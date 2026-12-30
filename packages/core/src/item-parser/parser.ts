/**
 * Parser for PoE 2 item tooltips copied with `Ctrl+C` (standard) or `Ctrl+Alt+C` (advanced,
 * with affix names, tiers, and roll ranges).
 *
 * @module
 */
import {
  parseAdvancedModHeader,
  parseRequiresLine,
  QUALITY_LINE_RE,
  splitItemLines,
  type AdvancedModHeader,
} from './lines.js';
import type {
  DefenceMetrics,
  ItemRarity,
  ItemRequirements,
  ModOrigin,
  ModValueRange,
  ParsedItem,
  ParsedMod,
  WaystoneMetrics,
  WeaponMetrics,
} from '../types/item.js';

const SECTION_DIVIDER = '--------';

const KNOWN_RARITIES = new Map<string, ItemRarity>([
  ['normal', 'Normal'],
  ['magic', 'Magic'],
  ['rare', 'Rare'],
  ['unique', 'Unique'],
  ['currency', 'Currency'],
  ['gem', 'Gem'],
  ['quest', 'Quest'],
]);

const RANGE_PAIR_RE =
  /(?<!\d)([+-]?\d+(?:\.\d+)?)\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)/g;
const SIMPLE_NUMBER_RE = /[+-]?\d+(?:\.\d+)?/g;
const ELEMENTAL_DAMAGE_RE = /^(?:Elemental|Fire|Cold|Lightning) Damage:/;

function normalizeLineEndings(input: string): string {
  return splitItemLines(input).join('\n').trim();
}

function parseDamageRange(line: string): [number, number] | undefined {
  const match = line.match(/(?<!\d)(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2])];
}

function parseFirstNumber(line: string): number | undefined {
  const match = line.match(/[+-]?(\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  return Number(match[0]);
}

function detectModOrigin(line: string, header?: AdvancedModHeader): {
  cleanLine: string;
  origin: ModOrigin;
} {
  let origin: ModOrigin = 'explicit';
  let cleanLine = line.trim();

  const tagPatterns: Array<[RegExp, ModOrigin]> = [
    [/\s*\(implicit\)\s*$/i, 'implicit'],
    [/\s*\(enchant\)\s*$/i, 'enchant'],
    [/\s*\(rune\)\s*$/i, 'rune'],
    [/\s*\(fractured\)\s*$/i, 'fractured'],
    [/\s*\(desecrated\)\s*$/i, 'desecrated'],
    [/\s*\(crafted\)\s*$/i, 'crafted'],
  ];

  for (const [pattern, detected] of tagPatterns) {
    if (pattern.test(cleanLine)) {
      origin = detected;
      cleanLine = cleanLine.replace(pattern, '').trim();
      break;
    }
  }

  if (origin === 'explicit' && header) {
    if (header.affixType === 'implicit') origin = 'implicit';
    else if (header.affixType === 'enchant') origin = 'enchant';
    else if (header.affixType === 'rune') origin = 'rune';
    else if (header.origin) origin = header.origin;
  }

  return { cleanLine: cleanLine.replace(/ [—–-] Unscalable Value$/, ''), origin };
}

function parseModValuesAndTemplate(rawLine: string): {
  displayText: string;
  template: string;
  values: ModValueRange[];
} {
  const values: ModValueRange[] = [];

  // Replace advanced ranges like `164(155-169)` -> `164` while capturing ranges
  const rangeMap: Array<{ value: number; min: number; max: number }> = [];
  const withoutRanges = rawLine.replace(
    RANGE_PAIR_RE,
    (_full, val: string, min: string, max: string) => {
      rangeMap.push({
        value: Number(val),
        min: Number(min),
        max: Number(max),
      });
      return val;
    },
  );

  // Extract all numbers in display order, attaching min/max where captured
  let rangeCursor = 0;
  const displayText = withoutRanges.replace(/\s+/g, ' ').trim();
  const template = displayText.replace(SIMPLE_NUMBER_RE, (match) => {
    const num = Number(match);
    const rangeCandidate = rangeMap[rangeCursor];
    if (rangeCandidate && rangeCandidate.value === num) {
      values.push(rangeCandidate);
      rangeCursor += 1;
    } else {
      values.push({ value: num });
    }
    return match.startsWith('+') ? '+#'.replace('#', '#') : '#';
  });

  // Normalize leading `+#` vs `#` consistently to `#` for trade stat matching
  const normalizedTemplate = template.replace(/\+#/g, '#');

  return {
    displayText,
    template: normalizedTemplate,
    values,
  };
}

function isMetadataOnlySection(lines: string[]): boolean {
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
    first === 'Corrupted' ||
    first === 'Mirrored' ||
    first === 'Unidentified' ||
    first.startsWith('Note:')
  );
}

/**
 * Checks if clipboard text looks like a Path of Exile 2 item export.
 */
export function isPoEItemClipboard(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeLineEndings(text);
  return (
    (normalized.includes('Item Class:') && normalized.includes('Rarity:')) ||
    (normalized.startsWith('Rarity:') && normalized.includes(SECTION_DIVIDER))
  );
}

const QUALITY_PREFIX_RE = /^(?:Superior|Exceptional|Synthesised)\s+/i;
const MAGIC_SUFFIX_RE = /\s+of\s+(?:the\s+)?[A-Za-z'-]+(?:\s+[A-Za-z'-]+)?$/i;
const MAGIC_POSSESSIVE_PREFIX_RE = /^[A-Za-z'-]+['’]s\s+/;

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips quality prefixes (`Superior`) and Magic prefix/suffix names from a 1-line
 * item header using parsed Ctrl+Alt+C affix names first, then safe offline heuristics.
 * Authoritative base-type matching against GGG's `/api/trade2/data/items` registry
 * further refines this inside `Trade2Client.resolveCanonicalBaseType()`.
 */
function cleanBaseTypeFromTitle(
  rawTitle: string,
  rarity: ItemRarity,
  mods: ParsedMod[],
): string {
  let candidate = rawTitle.trim();
  if (!candidate) return candidate;

  if (rarity === 'Normal' || rarity === 'Magic' || rarity === 'Rare') {
    candidate = candidate.replace(QUALITY_PREFIX_RE, '').trim();
  }

  if (rarity !== 'Magic') {
    return candidate;
  }

  // 1. Exact strip using parsed Ctrl+Alt+C Prefix/Suffix modifier names (100% accurate offline)
  let strippedByHeader = false;
  for (const mod of mods) {
    if (!mod.affixName) continue;
    if (mod.affixType === 'prefix') {
      const re = new RegExp(`^${escapeRegexLiteral(mod.affixName)}\\s+`, 'i');
      if (re.test(candidate)) {
        candidate = candidate.replace(re, '').trim();
        strippedByHeader = true;
      }
    } else if (mod.affixType === 'suffix') {
      const re = new RegExp(`\\s+${escapeRegexLiteral(mod.affixName)}$`, 'i');
      if (re.test(candidate)) {
        candidate = candidate.replace(re, '').trim();
        strippedByHeader = true;
      }
    }
  }

  // 2. Fallback heuristics for plain Ctrl+C Magic items (e.g. "Taskmaster's Rattling Sceptre of the Tempest")
  if (!strippedByHeader) {
    candidate = candidate.replace(MAGIC_SUFFIX_RE, '').trim();
    candidate = candidate.replace(MAGIC_POSSESSIVE_PREFIX_RE, '').trim();
  }

  return candidate || rawTitle.trim();
}

/**
 * Parses Path of Exile 2 clipboard text from either `Ctrl+Alt+C` (advanced) or `Ctrl+C` (basic).
 */
export function parsePoE2Item(rawInput: string): ParsedItem | null {
  if (!isPoEItemClipboard(rawInput)) {
    return null;
  }

  const normalized = normalizeLineEndings(rawInput);
  const rawSections = normalized
    .split(new RegExp(`\\n${SECTION_DIVIDER}\\n`, 'g'))
    .map((sec) =>
      sec
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && line !== SECTION_DIVIDER),
    )
    .filter((sec) => sec.length > 0);

  if (rawSections.length === 0) return null;

  const warnings: string[] = [];
  const headerLines = rawSections[0];

  let itemClass = 'Unknown';
  let rarity: ItemRarity = 'Unknown';
  const titleLines: string[] = [];

  for (const line of headerLines) {
    if (line.startsWith('Item Class:')) {
      itemClass = line.slice('Item Class:'.length).trim();
    } else if (line.startsWith('Rarity:')) {
      const rarityRaw = line.slice('Rarity:'.length).trim().toLowerCase();
      rarity = KNOWN_RARITIES.get(rarityRaw) ?? 'Unknown';
    } else {
      titleLines.push(line);
    }
  }

  let name = '';
  let baseType = '';
  if (titleLines.length >= 2) {
    name = titleLines[0];
    baseType = titleLines[1];
  } else if (titleLines.length === 1) {
    name = titleLines[0];
    baseType = titleLines[0];
  } else {
    warnings.push('Missing item name/base type in header section.');
  }

  const requirements: ItemRequirements = {};
  const weapon: WeaponMetrics = {};
  const defences: DefenceMetrics = {};
  const waystone: WaystoneMetrics = {};

  let itemLevel: number | undefined;
  let areaLevel: number | undefined;
  let gemLevel: number | undefined;
  let quality: number | undefined;
  let stackSize: number | undefined;
  let maxStackSize: number | undefined;
  let socketsCount: number | undefined;
  let corrupted = false;
  let mirrored = false;
  let unidentified = false;
  let isAdvancedCopy = false;

  const mods: ParsedMod[] = [];
  let modCounter = 0;
  let affixGroup = 0;
  let lastContentIndex = rawSections.length - 1;
  while (lastContentIndex > 0 && isMetadataOnlySection(rawSections[lastContentIndex])) lastContentIndex -= 1;

  for (let i = 1; i < rawSections.length; i++) {
    const section = rawSections[i];

    // Check single-flag sections
    if (section.length === 1) {
      if (section[0] === 'Corrupted') {
        corrupted = true;
        continue;
      }
      if (section[0] === 'Mirrored') {
        mirrored = true;
        continue;
      }
      if (section[0] === 'Unidentified') {
        unidentified = true;
        continue;
      }
      if (section[0].startsWith('Note:')) {
        continue;
      }
    }

    // Parse Requirements section (handles both multi-line and inline formats)
    if (section[0] === 'Requirements:') {
      for (const line of section.slice(1)) {
        const lvl = line.match(/Level:\s*(\d+)/i);
        const str = line.match(/Str:\s*(\d+)/i);
        const dex = line.match(/Dex:\s*(\d+)/i);
        const intMatch = line.match(/Int:\s*(\d+)/i);
        if (lvl) requirements.level = Number(lvl[1]);
        if (str) requirements.str = Number(str[1]);
        if (dex) requirements.dex = Number(dex[1]);
        if (intMatch) requirements.int = Number(intMatch[1]);
      }
      continue;
    }

    // Parse metadata / properties sections
    if (isMetadataOnlySection(section)) {
      for (const line of section) {
        const requires = parseRequiresLine(line);
        if (requires) {
          Object.assign(requirements, requires);
        } else if (line.startsWith('Item Level:')) {
          itemLevel = parseFirstNumber(line);
        } else if (line.startsWith('Area Level:')) {
          areaLevel = parseFirstNumber(line);
        } else if (line.startsWith('Gem Level:') || line.startsWith('Level:')) {
          gemLevel = parseFirstNumber(line);
        } else if (QUALITY_LINE_RE.test(line)) {
          quality = parseFirstNumber(line);
        } else if (line.startsWith('Stack Size:')) {
          const stackMatch = line.match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
          if (stackMatch) {
            stackSize = Number(stackMatch[1].replace(/,/g, ''));
            maxStackSize = Number(stackMatch[2].replace(/,/g, ''));
          }
        } else if (line.startsWith('Sockets:')) {
          const socketTokens = line
            .slice('Sockets:'.length)
            .trim()
            .split(/[\s-]+/)
            .filter(Boolean);
          socketsCount = socketTokens.length;
        } else if (line.startsWith('Physical Damage:')) {
          const range = parseDamageRange(line);
          if (range) {
            weapon.physicalMin = range[0];
            weapon.physicalMax = range[1];
          }
        } else if (ELEMENTAL_DAMAGE_RE.test(line)) {
          // May contain multiple ranges separated by commas: "12-30 (augmented), 8-15 (augmented)"
          const allRanges = [...line.matchAll(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g)];
          if (allRanges.length > 0) {
            let minSum = 0;
            let maxSum = 0;
            for (const m of allRanges) {
              minSum += Number(m[1]);
              maxSum += Number(m[2]);
            }
            weapon.elementalMin = (weapon.elementalMin ?? 0) + minSum;
            weapon.elementalMax = (weapon.elementalMax ?? 0) + maxSum;
          }
        } else if (line.startsWith('Chaos Damage:')) {
          const range = parseDamageRange(line);
          if (range) {
            weapon.chaosMin = range[0];
            weapon.chaosMax = range[1];
          }
        } else if (line.startsWith('Critical Hit Chance:')) {
          weapon.critChance = parseFirstNumber(line);
        } else if (line.startsWith('Attacks per Second:')) {
          weapon.attacksPerSecond = parseFirstNumber(line);
        } else if (line.startsWith('Armour:')) {
          defences.armour = parseFirstNumber(line);
        } else if (line.startsWith('Evasion Rating:')) {
          defences.evasion = parseFirstNumber(line);
        } else if (line.startsWith('Energy Shield:')) {
          defences.energyShield = parseFirstNumber(line);
        } else if (line.startsWith('Block chance:')) {
          defences.blockChance = parseFirstNumber(line);
        } else if (line.startsWith('Spirit:')) {
          defences.spirit = parseFirstNumber(line);
        } else if (line.startsWith('Waystone Tier:')) {
          waystone.tier = parseFirstNumber(line);
        } else if (line.startsWith('Waystone Drop Chance:')) {
          waystone.waystoneDropChance = parseFirstNumber(line);
        } else if (line.startsWith('Item Rarity:')) {
          waystone.itemRarity = parseFirstNumber(line);
        } else if (line.startsWith('Item Quantity:')) {
          waystone.itemQuantity = parseFirstNumber(line);
        } else if (line.startsWith('Monster Pack Size:')) {
          waystone.packSize = parseFirstNumber(line);
        } else if (line.startsWith('Revives Available:')) {
          waystone.revivesAvailable = parseFirstNumber(line);
        } else if (line === 'Corrupted') {
          corrupted = true;
        } else if (line === 'Mirrored') {
          mirrored = true;
        } else if (line === 'Unidentified') {
          unidentified = true;
        }
      }
      continue;
    }

    // Skip flavour text sections on Unique items (last section before `Corrupted`, `Note:` etc., without numbers/tags/headers)
    const isLikelyFlavourText =
      rarity === 'Unique' &&
      i === lastContentIndex &&
      !section.some(
        (l) =>
          parseAdvancedModHeader(l) !== null ||
          /\d/.test(l) ||
          /\((implicit|enchant|rune|fractured|desecrated|crafted)\)/i.test(l),
      );

    if (isLikelyFlavourText) {
      continue;
    }

    // Skip currency / gem description text on Currency/Gem items unless it has explicit mod headers
    if (
      (rarity === 'Currency' || rarity === 'Gem') &&
      !section.some((l) => parseAdvancedModHeader(l) !== null)
    ) {
      continue;
    }

    // Parse modifier lines (supporting both Ctrl+Alt+C advanced blocks and plain Ctrl+C lines)
    let pendingHeader: AdvancedModHeader | undefined;

    for (const line of section) {
      // Skip explanatory reminder lines in parentheses, e.g. "(Augmented values...)"
      if (/^\([^)]+\)$/.test(line)) {
        continue;
      }

      const header = parseAdvancedModHeader(line);
      if (header) {
        isAdvancedCopy = true;
        pendingHeader = header;
        affixGroup += 1;
        continue;
      }

      const { cleanLine, origin } = detectModOrigin(line, pendingHeader);
      if (RANGE_PAIR_RE.test(cleanLine)) {
        isAdvancedCopy = true;
      }
      RANGE_PAIR_RE.lastIndex = 0;

      const { displayText, template, values } = parseModValuesAndTemplate(cleanLine);

      modCounter += 1;
      mods.push({
        id: `mod_${modCounter}`,
        rawText: line,
        displayText,
        template,
        origin,
        affixType: pendingHeader?.affixType ?? (origin === 'implicit' ? 'implicit' : origin === 'rune' ? 'rune' : origin === 'enchant' ? 'enchant' : 'unknown'),
        affixName: pendingHeader?.affixName,
        tier: pendingHeader?.tier,
        affixGroup: pendingHeader ? affixGroup : undefined,
        tags: pendingHeader?.tags ?? [],
        values,
      });

      // Keep pendingHeader active only for multi-line hybrid mods until next header;
      // in basic mode pendingHeader is undefined.
    }
  }

  // Compute Weapon DPS metrics if Attacks per Second & damage exist
  const hasWeapon = Object.keys(weapon).length > 0;
  if (hasWeapon && weapon.attacksPerSecond) {
    const aps = weapon.attacksPerSecond;
    if (weapon.physicalMin !== undefined && weapon.physicalMax !== undefined) {
      weapon.physicalDps = Number((((weapon.physicalMin + weapon.physicalMax) / 2) * aps).toFixed(1));
    }
    if (weapon.elementalMin !== undefined && weapon.elementalMax !== undefined) {
      weapon.elementalDps = Number((((weapon.elementalMin + weapon.elementalMax) / 2) * aps).toFixed(1));
    }
    if (weapon.chaosMin !== undefined && weapon.chaosMax !== undefined) {
      weapon.chaosDps = Number((((weapon.chaosMin + weapon.chaosMax) / 2) * aps).toFixed(1));
    }
    const total = (weapon.physicalDps ?? 0) + (weapon.elementalDps ?? 0) + (weapon.chaosDps ?? 0);
    if (total > 0) {
      weapon.totalDps = Number(total.toFixed(1));
    }
  }

  const resolvedBaseType =
    titleLines.length === 1
      ? cleanBaseTypeFromTitle(baseType, rarity, mods)
      : baseType.replace(QUALITY_PREFIX_RE, '').trim();

  return {
    rawText: rawInput,
    isAdvancedCopy,
    itemClass,
    rarity,
    name,
    baseType: resolvedBaseType || baseType,
    itemLevel,
    areaLevel,
    gemLevel,
    quality,
    stackSize,
    maxStackSize,
    socketsCount,
    corrupted,
    mirrored,
    unidentified,
    requirements,
    weapon: hasWeapon ? weapon : undefined,
    defences: Object.keys(defences).length > 0 ? defences : undefined,
    waystone: Object.keys(waystone).length > 0 ? waystone : undefined,
    mods,
    parseWarnings: warnings,
  };
}
