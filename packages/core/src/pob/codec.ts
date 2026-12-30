/**
 * Pure TypeScript Path of Building (PoE 2) build codec: bidirectional serialization between
 * {@link PobBuildDocument}, `<PathOfBuilding2>` XML, URL-safe Base64 + zlib share codes,
 * `pobb.in` URLs, and stat-delta computation.
 *
 * Zero `node:*` or `electron` imports; zlib compression is injected via {@link PobZlibCodec}.
 *
 * @module
 */
import {
  PobBuildDocumentSchema,
  type PobAttributeChoice,
  type PobBuildConfig,
  type PobBuildDocument,
  type PobBuildItem,
  type PobCalculationSummary,
  type PobGem,
  type PobItemSet,
  type PobSkillGroup,
  type PobSkillSet,
  type PobStatDelta,
  type PobTreeSpec,
  type PobZlibCodec,
} from './types.js';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

/** Parsed `pobb.in` share URL components. */
export interface ParsedPobbInUrl {
  /** Paste identifier (for example `abc123XYZ`). */
  id: string;
  /** Optional username when the link uses `/u/<username>/<id>`. */
  username?: string;
  /** Canonical HTTPS link to view the build on `pobb.in`. */
  canonicalUrl: string;
  /** Raw PoB share-code fetch endpoint (`https://pobb.in/.../raw`). */
  rawUrl: string;
}

/**
 * Parses a `pobb.in` build link (`https://pobb.in/<id>`, `https://pobb.in/u/<user>/<id>`,
 * with or without `/raw`).
 *
 * @param input - Candidate URL string.
 * @returns Parsed URL endpoints, or `null` when `input` is not a valid `pobb.in` link.
 */
export function parsePobbInUrl(input: string): ParsedPobbInUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'pobb.in' && host !== 'www.pobb.in') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  if (segments[segments.length - 1].toLowerCase() === 'raw') {
    segments.pop();
  }

  let username: string | undefined;
  let id: string;
  if (segments.length === 3 && segments[0].toLowerCase() === 'u') {
    username = segments[1];
    id = segments[2];
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(username)) return null;
  } else if (segments.length === 1) {
    id = segments[0];
  } else {
    return null;
  }

  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null;

  const basePath = username ? `u/${username}/${id}` : id;
  return {
    id,
    username,
    canonicalUrl: `https://pobb.in/${basePath}`,
    rawUrl: `https://pobb.in/${basePath}/raw`,
  };
}

/**
 * Encodes raw bytes to URL-safe Base64 (`-` and `_`, matching desktop Path of Building).
 *
 * @param bytes - Input byte buffer.
 * @returns URL-safe Base64 string.
 */
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    out += has1 ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=';
    out += has2 ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Decodes standard or URL-safe Base64 (ignoring whitespace) into raw bytes.
 *
 * @param input - Base64 or Base64URL string.
 * @returns Decoded byte array.
 * @throws `Error` when `input` contains invalid Base64 characters.
 */
export function decodeBase64Url(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned) return new Uint8Array(0);
  const padMod = cleaned.length % 4;
  if (padMod === 1) {
    throw new Error('Invalid PoB share code: malformed Base64 length.');
  }
  const padded = padMod === 0 ? cleaned : cleaned + '='.repeat(4 - padMod);

  let padding = 0;
  if (padded.endsWith('==')) padding = 2;
  else if (padded.endsWith('=')) padding = 1;

  const byteLen = (padded.length / 4) * 3 - padding;
  const out = new Uint8Array(byteLen);
  let outIdx = 0;

  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded.charCodeAt(i);
    const c1 = padded.charCodeAt(i + 1);
    const c2 = padded.charCodeAt(i + 2);
    const c3 = padded.charCodeAt(i + 3);

    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : 255;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : 255;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2] : 255;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3] : 255;

    if (v0 === 255 || v1 === 255 || v2 === 255 || v3 === 255) {
      throw new Error('Invalid PoB share code: non-Base64 character encountered.');
    }

    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < byteLen) out[outIdx++] = (triplet >> 16) & 0xff;
    if (outIdx < byteLen) out[outIdx++] = (triplet >> 8) & 0xff;
    if (outIdx < byteLen) out[outIdx++] = triplet & 0xff;
  }

  return out;
}

/** Maximum accepted share-code length in characters (real PoB 2 codes are well under 200k). */
export const POB_SHARE_CODE_MAX_CHARS = 2 * 1024 * 1024;

/** Maximum accepted PoB XML size, both pasted directly and after inflating a share code. */
export const POB_XML_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Decodes a Path of Building share code (URL-safe Base64 + zlib deflate) into raw XML text.
 *
 * @param shareCode - Base64 + zlib encoded PoB share code.
 * @param zlib - Host zlib implementation.
 * @returns Decoded XML string (`<PathOfBuilding2>...</PathOfBuilding2>` or `<PathOfBuilding>`).
 * @throws `Error` when the code is too long, cannot be decoded, inflates past
 *   {@link POB_XML_MAX_BYTES}, or is not PoB XML.
 */
export function decodePobShareCode(shareCode: string, zlib: PobZlibCodec): string {
  if (shareCode.length > POB_SHARE_CODE_MAX_CHARS) {
    throw new Error(`Invalid PoB share code: longer than ${POB_SHARE_CODE_MAX_CHARS} characters.`);
  }
  const compressed = decodeBase64Url(shareCode);
  if (compressed.length < 2) {
    throw new Error('Invalid PoB share code: payload is empty.');
  }
  let xmlBytes: Uint8Array;
  try {
    xmlBytes = zlib.inflate(compressed, POB_XML_MAX_BYTES);
  } catch (err) {
    throw new Error(
      `Invalid PoB share code: could not decompress within ${POB_XML_MAX_BYTES} bytes (${
        err instanceof Error ? err.message : String(err)
      }).`,
    );
  }
  if (xmlBytes.length > POB_XML_MAX_BYTES) {
    throw new Error(`Invalid PoB share code: decompressed XML exceeds ${POB_XML_MAX_BYTES} bytes.`);
  }
  const xml = utf8Decoder.decode(xmlBytes).trim();
  if (!xml.includes('<PathOfBuilding')) {
    throw new Error('Decoded payload does not contain valid Path of Building XML.');
  }
  return xml;
}

/**
 * Encodes a Path of Building XML string into a standard share code (zlib deflate + URL-safe Base64).
 *
 * @param xml - Valid `<PathOfBuilding2>` XML text.
 * @param zlib - Host zlib implementation.
 * @returns Share code compatible with desktop Path of Building and `pobb.in`.
 */
export function encodePobShareCode(xml: string, zlib: PobZlibCodec): string {
  const bytes = utf8Encoder.encode(xml.trim());
  const compressed = zlib.deflate(bytes);
  return encodeBase64Url(compressed);
}

/** Escapes special XML characters for attribute values and text nodes. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Unescapes standard XML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, numeric refs). */
export function unescapeXml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
    switch (ent) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const codePoint =
          ent.startsWith('#x') || ent.startsWith('#X')
            ? parseInt(ent.slice(2), 16)
            : parseInt(ent.slice(1), 10);
        // Out-of-range or surrogate code points would make String.fromCodePoint throw.
        const valid =
          Number.isInteger(codePoint) &&
          codePoint >= 0 &&
          codePoint <= 0x10ffff &&
          (codePoint < 0xd800 || codePoint > 0xdfff);
        return valid ? String.fromCodePoint(codePoint) : '�';
      }
    }
  });
}

interface XmlElementNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlElementNode[];
  text: string;
  rawXml: string;
}

/** Far above any real element, and low enough that a crafted one cannot stall the app. */
const MAX_XML_ATTRIBUTES = 256;

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /(?<![\w:.-])([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    if (++count > MAX_XML_ATTRIBUTES) {
      throw new Error('Invalid PoB XML: too many attributes on one element.');
    }
    attrs[match[1]] = unescapeXml(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

function stripDelimitedRegions(input: string, open: string, close: string, caseInsensitive = false): string {
  const haystack = caseInsensitive ? input.toLowerCase() : input;
  const openNeedle = caseInsensitive ? open.toLowerCase() : open;
  let cursor = 0;
  let out = '';
  while (cursor < input.length) {
    const start = haystack.indexOf(openNeedle, cursor);
    if (start === -1) {
      out += input.slice(cursor);
      break;
    }
    out += input.slice(cursor, start);
    const end = haystack.indexOf(close, start + openNeedle.length);
    if (end === -1) {
      // Unterminated comment/prolog: preserve the rest verbatim rather than backtracking.
      out += input.slice(start);
      break;
    }
    cursor = end + close.length;
  }
  return out;
}

/** Far above any real build, and low enough that a crafted share code cannot stall the app. */
const MAX_XML_DEPTH = 256;
const MAX_XML_ELEMENTS = 250_000;

function parseXmlTree(xmlInput: string): XmlElementNode | null {
  const withoutBom = xmlInput.startsWith('\uFEFF') ? xmlInput.slice(1) : xmlInput;
  const withoutProlog = stripDelimitedRegions(withoutBom, '<?xml', '?>', true);
  const cleaned = stripDelimitedRegions(withoutProlog, '<!--', '-->', false).trim();

  const stack: Array<{ node: XmlElementNode; startOffset: number }> = [];
  const openTags = new Map<string, number>();
  let elementCount = 0;
  let root: XmlElementNode | null = null;
  // Single whitespace lead-in before `[^<>]*?` eliminates catastrophic/polynomial backtracking.
  const tagRe = /<(\/)?([A-Za-z_][\w:.-]*)((?:\s[^<>]*?)?)(\/)?>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(cleaned)) !== null) {
    const [fullMatch, isClosing, tagName, rawAttrs, isSelfClosing] = match;
    const textChunk = cleaned.slice(lastIndex, match.index);
    if (textChunk && stack.length > 0) {
      stack[stack.length - 1].node.text += unescapeXml(textChunk);
    }
    lastIndex = match.index + fullMatch.length;

    if (isClosing) {
      if (!openTags.get(tagName)) continue;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].node.tag === tagName) {
          const closed = stack.splice(s);
          for (const { node } of closed) openTags.set(node.tag, openTags.get(node.tag)! - 1);
          closed[0].node.rawXml = cleaned.slice(closed[0].startOffset, lastIndex);
          break;
        }
      }
      continue;
    }

    if (++elementCount > MAX_XML_ELEMENTS || stack.length > MAX_XML_DEPTH) {
      throw new Error('Invalid PoB XML: too many or too deeply nested elements.');
    }
    const node: XmlElementNode = {
      tag: tagName,
      attrs: parseXmlAttributes(rawAttrs ?? ''),
      children: [],
      text: '',
      rawXml: fullMatch,
    };

    if (stack.length > 0) {
      stack[stack.length - 1].node.children.push(node);
    } else if (!root) {
      root = node;
    }

    if (!isSelfClosing) {
      stack.push({ node, startOffset: match.index });
      openTags.set(tagName, (openTags.get(tagName) ?? 0) + 1);
    }
  }

  return root;
}

/**
 * Attributes {@link serializePobXml} writes itself, and older ones that upstream would let override
 * them (`active` for `enabled`, a group's `skillPart` for that of its first gem).
 */
const GEM_ATTRS = ['nameSpec', 'skillId', 'gemId', 'variantId', 'level', 'quality', 'enabled', 'count'];
const SKILL_ATTRS = [
  'label',
  'slot',
  'source',
  'enabled',
  'active',
  'includeInFullDPS',
  'includeInFullDps',
  'mainActiveSkill',
  'skillPart',
];
const ITEM_SET_ATTRS = ['id', 'title'];

/** Children of `<Build>` that are input; the others are results that desktop PoB cached. */
const BUILD_INPUT_TAGS = ['Spectre', 'BeastCompanion', 'TimelessData'];

/** Rebuilds an element from its parsed form, so kept XML is balanced and escaped whatever was imported. */
function renderXmlNode(node: XmlElementNode): string {
  let body = escapeXml(node.text.trim());
  for (const child of node.children) body += renderXmlNode(child);
  const open = `<${node.tag}${renderExtraAttrs(node.attrs)}`;
  return body ? `${open}>${body}</${node.tag}>` : `${open}/>`;
}

function renderExtraAttrs(attrs: Record<string, string> = {}): string {
  let out = '';
  for (const [name, value] of Object.entries(attrs)) out += ` ${name}="${escapeXml(value)}"`;
  return out;
}

/** Attributes the document model has no field for. Upstream would read `x-level` as `level`. */
function collectExtraAttrs(node: XmlElementNode, known: string[]): Record<string, string> | undefined {
  const extra = Object.entries(node.attrs).filter(
    ([name]) => /^[A-Za-z][A-Za-z0-9]*$/.test(name) && !known.includes(name) && !(name in Object.prototype),
  );
  return extra.length > 0 ? Object.fromEntries(extra) : undefined;
}

function renderNodes(nodes: XmlElementNode[]): string[] | undefined {
  return nodes.length > 0 ? nodes.map(renderXmlNode) : undefined;
}

function parseIntList(csv?: string): number[] {
  if (!csv) return [];
  const out: number[] = [];
  for (const part of csv.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const n = Number(trimmed);
    if (Number.isInteger(n) && n >= 0) out.push(n);
  }
  return out;
}

function parseBoolAttr(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  return fallback;
}

function parseItemHeaderFromRawText(rawText: string): {
  name: string;
  baseType: string;
  rarity: string;
  itemClass?: string;
} {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let rarity = 'Rare';
  let itemClass: string | undefined;
  const titles: string[] = [];

  for (const line of lines) {
    if (line.startsWith('Rarity:')) {
      const raw = line.slice('Rarity:'.length).trim();
      rarity = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
    } else if (line.startsWith('Item Class:')) {
      itemClass = line.slice('Item Class:'.length).trim();
    } else if (
      line.startsWith('Unique ID:') ||
      line.startsWith('Item Level:') ||
      line.startsWith('Quality:') ||
      line.startsWith('Sockets:') ||
      line.startsWith('LevelReq:') ||
      line.startsWith('Implicits:') ||
      line.startsWith('Crafted:') ||
      line.startsWith('Prefix:') ||
      line.startsWith('Suffix:') ||
      line.startsWith('Variant:') ||
      line.startsWith('Selected Variant:') ||
      line === '--------'
    ) {
      break;
    } else if (titles.length < 2) {
      titles.push(line);
    }
  }

  const name = titles[0] || 'Unknown Item';
  const baseType = titles[1] || titles[0] || '';
  return { name, baseType, rarity, itemClass };
}

function parseAttributeChoices(raw?: string): Record<string, PobAttributeChoice> {
  const out: Record<string, PobAttributeChoice> = {};
  if (!raw) return out;
  for (const pair of raw.split(',')) {
    const [nodeIdStr, attr] = pair.split(':').map((s) => s.trim());
    if (nodeIdStr && (attr === 'str' || attr === 'dex' || attr === 'int')) {
      out[nodeIdStr] = attr;
    }
  }
  return out;
}

/** Upstream's `<Overrides>` element: the only place its engine reads attribute choices from. */
function formatOverrides(spec: PobTreeSpec): string[] {
  const nodesOf = (attr: PobAttributeChoice) =>
    Object.keys(spec.attributeChoices)
      .filter((id) => /^\d+$/.test(id) && spec.attributeChoices[id] === attr)
      .join(',');
  const [str, dex, int] = [nodesOf('str'), nodesOf('dex'), nodesOf('int')];
  const kept = spec.overridesXml ?? [];
  if (!str && !dex && !int && kept.length === 0) return [];

  // Upstream nests other attribute types inside AttributeOverride and fails on a missing list.
  const isOther = (raw: string) => /^<other\b/.test(raw);
  return [
    '<Overrides>',
    ...kept.filter((raw) => !isOther(raw)),
    `<AttributeOverride strNodes="${str}" dexNodes="${dex}" intNodes="${int}">${kept.filter(isOther).join('')}</AttributeOverride>`,
    '</Overrides>',
  ];
}

/** Reads `enemyIsBoss` the way upstream does; without a value upstream assumes a Pinnacle boss. */
function parseEnemyIsBoss(raw: string): PobBuildConfig['enemyIsBoss'] {
  switch (raw.trim().toLowerCase()) {
    case 'none':
      return 'None';
    case 'boss':
    case 'uber atziri':
      return 'Boss';
    case 'uber':
      return 'Uber';
    default:
      return 'Pinnacle';
  }
}

/**
 * Corrects the enemy preset of a build saved before {@link serializePobXml} always wrote it. Such a
 * build says `None` while its XML names no preset, so it was calculated against upstream's default
 * Pinnacle boss. Showing that keeps its results the same when it is next saved.
 *
 * @param doc - Build document as stored.
 * @param xmlText - XML stored with it.
 * @returns `doc`, or a copy with the preset it was calculated with.
 */
export function restoreLegacyPobEnemy(doc: PobBuildDocument, xmlText: string): PobBuildDocument {
  if (doc.config.enemyIsBoss !== 'None' || xmlText.includes('name="enemyIsBoss"')) return doc;
  return { ...doc, config: { ...doc.config, enemyIsBoss: 'Pinnacle' } };
}

/**
 * Parses a Path of Building XML document (`<PathOfBuilding2>` or `<PathOfBuilding>`) into a
 * validated {@link PobBuildDocument}, preserving unknown top-level XML blocks for lossless re-export.
 *
 * @param xml - Raw PoB XML string.
 * @param options - Optional local ID, build name override, originating `pobb.in` URL, and clock.
 * @returns Validated {@link PobBuildDocument}.
 * @throws `Error` when the XML has no `<PathOfBuilding*>` root element.
 */
export function parsePobXml(
  xml: string,
  options?: {
    id?: string;
    name?: string;
    sourceUrl?: string;
    nowMs?: number;
  },
): PobBuildDocument {
  const root = parseXmlTree(xml);
  if (!root || (root.tag !== 'PathOfBuilding2' && root.tag !== 'PathOfBuilding')) {
    throw new Error('Invalid PoB XML: missing <PathOfBuilding2> or <PathOfBuilding> root element.');
  }

  const nowMs = options?.nowMs ?? Date.now();
  const knownTopTags = new Set(['Build', 'Tree', 'Items', 'Skills', 'Config', 'Notes']);
  const passthroughXml: string[] = [];
  let buildXml: string[] | undefined;

  let className = 'Ranger';
  let ascendancyName = 'None';
  let level = 1;
  let mainSocketGroup = 1;
  let notes = '';
  let activeSpecIndex = 0;
  let activeItemSetId = 1;
  let activeSkillSetId = 1;
  const treeSpecs: PobTreeSpec[] = [];
  const items: PobBuildItem[] = [];
  const itemSets: PobItemSet[] = [];
  const skillSets: PobSkillSet[] = [];
  let skillGroups: PobSkillGroup[] = [];
  let enemyIsBoss = parseEnemyIsBoss('');
  let enemyLevel: number | undefined;
  let configSet: Pick<PobBuildConfig, 'activeSetId' | 'activeSetTitle' | 'activeSetXml' | 'otherSetsXml'> = {};
  const configEntries: Record<string, boolean | number | string> = {};

  const parseSkillContainer = (elements: XmlElementNode[]): PobSkillGroup[] => {
    const out: PobSkillGroup[] = [];
    for (const skillEl of elements) {
      if (skillEl.tag !== 'Skill') continue;
      const gems: PobGem[] = [];
      for (const gemEl of skillEl.children) {
        if (gemEl.tag !== 'Gem' && gemEl.tag !== 'Ability') continue;
        const nameSpec = (gemEl.attrs.nameSpec || gemEl.attrs.skillId || '').trim();
        if (!nameSpec) continue;
        gems.push({
          nameSpec,
          skillId: gemEl.attrs.skillId || undefined,
          gemId: gemEl.attrs.gemId || undefined,
          variantId: gemEl.attrs.variantId || undefined,
          level: Math.min(40, Math.max(1, Number(gemEl.attrs.level) || 20)),
          quality: Math.min(30, Math.max(0, Number(gemEl.attrs.quality) || 0)),
          enabled: parseBoolAttr(gemEl.attrs.enabled, true),
          count: Math.min(100, Math.max(1, Number(gemEl.attrs.count) || 1)),
          extraAttrs: collectExtraAttrs(gemEl, GEM_ATTRS),
          extraXml: renderNodes(gemEl.children),
        });
      }
      out.push({
        label: skillEl.attrs.label || '',
        slot: skillEl.attrs.slot || '',
        source: skillEl.attrs.source || undefined,
        enabled: parseBoolAttr(skillEl.attrs.enabled, true),
        includeInFullDps: parseBoolAttr(skillEl.attrs.includeInFullDPS ?? skillEl.attrs.includeInFullDps, false),
        mainActiveSkill: Math.max(1, Number(skillEl.attrs.mainActiveSkill) || 1),
        gems,
        extraAttrs: collectExtraAttrs(skillEl, SKILL_ATTRS),
      });
    }
    return out;
  };

  for (const child of root.children) {
    if (!knownTopTags.has(child.tag)) {
      passthroughXml.push(child.rawXml);
      continue;
    }

    if (child.tag === 'Build') {
      className = child.attrs.className || child.attrs.class || className;
      ascendancyName = child.attrs.ascendClassName || child.attrs.ascendancy || ascendancyName;
      const parsedLvl = Number(child.attrs.level);
      if (Number.isInteger(parsedLvl) && parsedLvl >= 1 && parsedLvl <= 100) {
        level = parsedLvl;
      }
      const parsedMain = Number(child.attrs.mainSocketGroup);
      if (Number.isInteger(parsedMain) && parsedMain >= 1) {
        mainSocketGroup = parsedMain;
      }
      buildXml = renderNodes(child.children.filter((c) => BUILD_INPUT_TAGS.includes(c.tag)));
    } else if (child.tag === 'Notes') {
      notes = child.text.trim();
    } else if (child.tag === 'Tree') {
      const activeSpec = Number(child.attrs.activeSpec);
      if (Number.isInteger(activeSpec) && activeSpec >= 1) {
        activeSpecIndex = activeSpec - 1;
      }
      for (const specNode of child.children) {
        if (specNode.tag !== 'Spec') continue;
        const sockets: Record<string, number> = {};
        let url: string | undefined;
        let weaponSet1Nodes = parseIntList(specNode.attrs.weaponSet1Nodes);
        let weaponSet2Nodes = parseIntList(specNode.attrs.weaponSet2Nodes);
        const plannedNodes = parseIntList(specNode.attrs.poetoolkitPlannedNodes);
        // Written by earlier PoEToolkit versions instead of <Overrides>.
        const attributeChoices = parseAttributeChoices(specNode.attrs.poetoolkitAttributeChoices);
        const overridesXml: string[] = [];

        for (const sub of specNode.children) {
          if (sub.tag === 'URL') {
            const trimmedUrl = sub.text.trim();
            if (trimmedUrl) url = trimmedUrl;
          } else if (sub.tag === 'Sockets') {
            for (const s of sub.children) {
              if (s.tag === 'Socket' && s.attrs.nodeId && s.attrs.itemId) {
                const itemId = Number(s.attrs.itemId);
                if (Number.isInteger(itemId) && itemId >= 1) {
                  sockets[s.attrs.nodeId] = itemId;
                }
              }
            }
          } else if (sub.tag === 'WeaponSet1') {
            const setNodes = parseIntList(sub.attrs.nodes);
            if (setNodes.length > 0) weaponSet1Nodes = setNodes;
          } else if (sub.tag === 'WeaponSet2') {
            const setNodes = parseIntList(sub.attrs.nodes);
            if (setNodes.length > 0) weaponSet2Nodes = setNodes;
          } else if (sub.tag === 'WeaponSet') {
            const setNum = Number(sub.attrs.id);
            const setNodes = parseIntList(sub.attrs.nodes);
            if (setNum === 1 && setNodes.length > 0) weaponSet1Nodes = setNodes;
            if (setNum === 2 && setNodes.length > 0) weaponSet2Nodes = setNodes;
          } else if (sub.tag === 'Overrides') {
            for (const override of sub.children) {
              if (override.tag === 'VariantOverride') overridesXml.push(override.rawXml);
              if (override.tag !== 'AttributeOverride') continue;
              for (const attr of ['str', 'dex', 'int'] as const) {
                for (const id of parseIntList(override.attrs[`${attr}Nodes`])) attributeChoices[id] = attr;
              }
              for (const other of override.children) {
                if (other.tag === 'other') overridesXml.push(other.rawXml);
              }
            }
          }
        }

        const parsedSecondaryAsc =
          specNode.attrs.secondaryAscendClassId !== undefined
            ? Number(specNode.attrs.secondaryAscendClassId)
            : undefined;

        treeSpecs.push({
          title: specNode.attrs.title || `Spec ${treeSpecs.length + 1}`,
          treeVersion: specNode.attrs.treeVersion || '1_0',
          classId: Math.max(0, Number(specNode.attrs.classId) || 0),
          ascendClassId: Math.max(0, Number(specNode.attrs.ascendClassId) || 0),
          secondaryAscendClassId:
            parsedSecondaryAsc !== undefined && Number.isInteger(parsedSecondaryAsc) && parsedSecondaryAsc >= 0
              ? parsedSecondaryAsc
              : undefined,
          masteryEffects: specNode.attrs.masteryEffects || undefined,
          nodes: parseIntList(specNode.attrs.nodes),
          plannedNodes,
          weaponSet1Nodes,
          weaponSet2Nodes,
          sockets,
          attributeChoices,
          overridesXml: overridesXml.length > 0 ? overridesXml : undefined,
          url,
        });
      }
    } else if (child.tag === 'Items') {
      const parsedActiveSet = Number(child.attrs.activeItemSet);
      if (Number.isInteger(parsedActiveSet) && parsedActiveSet >= 1) {
        activeItemSetId = parsedActiveSet;
      }
      const fallbackSlots: Record<string, number> = {};
      const fallbackActiveSlots: Record<string, boolean> = {};
      for (const itemChild of child.children) {
        if (itemChild.tag === 'Item') {
          const id = Number(itemChild.attrs.id);
          if (!Number.isInteger(id) || id < 1) continue;
          const rawText = itemChild.text.trim();
          const hdr = parseItemHeaderFromRawText(rawText);
          items.push({
            id,
            rawText,
            name: hdr.name,
            baseType: hdr.baseType,
            rarity: hdr.rarity,
            itemClass: hdr.itemClass,
            variant: itemChild.attrs.variant,
          });
        } else if (itemChild.tag === 'ItemSet') {
          const setId = Number(itemChild.attrs.id) || itemSets.length + 1;
          const slots: Record<string, number> = {};
          const activeSlots: Record<string, boolean> = {};
          for (const slotEl of itemChild.children) {
            if (slotEl.tag === 'Slot' && slotEl.attrs.name) {
              if (slotEl.attrs.itemId) {
                const itemId = Number(slotEl.attrs.itemId);
                if (Number.isInteger(itemId) && itemId >= 1) {
                  slots[slotEl.attrs.name] = itemId;
                }
              }
              if (slotEl.attrs.active !== undefined && parseBoolAttr(slotEl.attrs.active, false)) {
                activeSlots[slotEl.attrs.name] = true;
              }
            }
          }
          itemSets.push({
            id: setId,
            title: itemChild.attrs.title || `Set ${setId}`,
            slots,
            activeSlots: Object.keys(activeSlots).length > 0 ? activeSlots : undefined,
            extraAttrs: collectExtraAttrs(itemChild, ITEM_SET_ATTRS),
            extraXml: renderNodes(itemChild.children.filter((c) => c.tag !== 'Slot')),
          });
        } else if (itemChild.tag === 'Slot' && itemChild.attrs.name) {
          if (itemChild.attrs.itemId) {
            const itemId = Number(itemChild.attrs.itemId);
            if (Number.isInteger(itemId) && itemId >= 1) {
              fallbackSlots[itemChild.attrs.name] = itemId;
            }
          }
          if (itemChild.attrs.active !== undefined && parseBoolAttr(itemChild.attrs.active, false)) {
            fallbackActiveSlots[itemChild.attrs.name] = true;
          }
        }
      }
      if (itemSets.length === 0) {
        itemSets.push({
          id: 1,
          title: 'Default',
          slots: fallbackSlots,
          activeSlots: Object.keys(fallbackActiveSlots).length > 0 ? fallbackActiveSlots : undefined,
        });
      }
    } else if (child.tag === 'Skills') {
      const parsedActiveSkillSet = Number(child.attrs.activeSkillSet);
      if (Number.isInteger(parsedActiveSkillSet) && parsedActiveSkillSet >= 1) {
        activeSkillSetId = parsedActiveSkillSet;
      }
      const skillSetEls = child.children.filter((c) => c.tag === 'SkillSet');
      if (skillSetEls.length > 0) {
        for (const setEl of skillSetEls) {
          const setId = Number(setEl.attrs.id) || skillSets.length + 1;
          skillSets.push({
            id: setId,
            title: setEl.attrs.title || `Set ${setId}`,
            skillGroups: parseSkillContainer(setEl.children),
          });
        }
        const activeSet = skillSets.find((s) => s.id === activeSkillSetId) ?? skillSets[0];
        activeSkillSetId = activeSet.id;
        skillGroups = activeSet.skillGroups;
      } else {
        skillGroups = parseSkillContainer(child.children);
        skillSets.push({ id: 1, title: 'Default', skillGroups });
        activeSkillSetId = 1;
      }
    } else if (child.tag === 'Config') {
      const activeConfigSetId = Number(child.attrs.activeConfigSet) || 1;
      const configSetEls = child.children.filter((c) => c.tag === 'ConfigSet');
      const activeSetEl =
        configSetEls.find((s) => Number(s.attrs.id) === activeConfigSetId) ?? configSetEls[0];
      const inputContainer = (activeSetEl ?? child).children;
      const activeSetId = Number(activeSetEl?.attrs.id);
      configSet = {
        activeSetId: Number.isInteger(activeSetId) && activeSetId >= 1 ? activeSetId : undefined,
        activeSetTitle: activeSetEl?.attrs.title?.slice(0, 128) || undefined,
        activeSetXml: inputContainer.filter((c) => c.tag !== 'Input').map((c) => c.rawXml),
        otherSetsXml: configSetEls.filter((s) => s !== activeSetEl).map((s) => s.rawXml),
      };

      for (const inp of inputContainer) {
        if (inp.tag !== 'Input' || !inp.attrs.name) continue;
        const key = inp.attrs.name;
        if (inp.attrs.boolean !== undefined) {
          configEntries[key] = parseBoolAttr(inp.attrs.boolean, false);
        } else if (inp.attrs.number !== undefined) {
          const num = Number(inp.attrs.number);
          if (Number.isFinite(num)) {
            configEntries[key] = num;
            if (key === 'enemyLevel' && Number.isInteger(num) && num >= 1 && num <= 100) {
              enemyLevel = num;
            }
          }
        } else if (inp.attrs.string !== undefined) {
          configEntries[key] = inp.attrs.string;
          if (key === 'enemyIsBoss') enemyIsBoss = parseEnemyIsBoss(inp.attrs.string);
        }
      }
    }
  }

  if (treeSpecs.length === 0) {
    treeSpecs.push({
      title: 'Default',
      treeVersion: '1_0',
      classId: 0,
      ascendClassId: 0,
      nodes: [],
      plannedNodes: [],
      weaponSet1Nodes: [],
      weaponSet2Nodes: [],
      sockets: {},
      attributeChoices: {},
    });
  }

  if (itemSets.length === 0) {
    itemSets.push({ id: 1, title: 'Default', slots: {} });
  }

  const clampedSpecIndex = Math.min(Math.max(0, activeSpecIndex), treeSpecs.length - 1);
  const defaultBuildName =
    ascendancyName && ascendancyName !== 'None'
      ? `${ascendancyName} Lv.${level}`
      : `${className} Lv.${level}`;

  return PobBuildDocumentSchema.parse({
    id: options?.id ?? `build_${nowMs}`,
    name: options?.name?.trim() || defaultBuildName,
    className,
    ascendancyName,
    level,
    notes,
    sourceUrl: options?.sourceUrl,
    mainSocketGroup,
    activeSpecIndex: clampedSpecIndex,
    activeItemSetId,
    activeSkillSetId: skillSets.length > 0 ? activeSkillSetId : undefined,
    treeSpecs,
    items,
    itemSets,
    skillGroups,
    skillSets: skillSets.length > 0 ? skillSets : undefined,
    config: {
      enemyIsBoss,
      enemyLevel,
      entries: configEntries,
      ...configSet,
    },
    buildXml,
    passthroughXml,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });
}

/**
 * Serializes a {@link PobBuildDocument} into valid desktop-PoB-compatible `<PathOfBuilding2>` XML,
 * including passthrough XML fragments preserved from imported builds.
 *
 * @param doc - Build document to serialize.
 * @returns Formatted `<PathOfBuilding2>` XML string.
 */
export function serializePobXml(doc: PobBuildDocument): string {
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<PathOfBuilding2>');

  const activeSpec = doc.treeSpecs[doc.activeSpecIndex] ?? doc.treeSpecs[0];
  const buildXml = doc.buildXml ?? [];
  lines.push(
    `\t<Build level="${doc.level}" targetVersion="0_1" className="${escapeXml(doc.className)}" ascendClassName="${escapeXml(doc.ascendancyName)}" mainSocketGroup="${doc.mainSocketGroup}"${buildXml.length > 0 ? '' : '/'}>`,
  );
  if (buildXml.length > 0) lines.push(...buildXml.map((raw) => `\t\t${raw}`), '\t</Build>');

  // <Tree>
  lines.push(`\t<Tree activeSpec="${doc.activeSpecIndex + 1}">`);
  const specsToEmit =
    doc.treeSpecs.length > 0
      ? doc.treeSpecs
      : [
          {
            title: 'Default',
            treeVersion: activeSpec?.treeVersion ?? '1_0',
            classId: 0,
            ascendClassId: 0,
            nodes: [],
            plannedNodes: [],
            weaponSet1Nodes: [],
            weaponSet2Nodes: [],
            sockets: {},
            attributeChoices: {},
          },
        ];

  for (const spec of specsToEmit) {
    const attrParts = [
      `title="${escapeXml(spec.title)}"`,
      `treeVersion="${escapeXml(spec.treeVersion)}"`,
      `classId="${spec.classId}"`,
      `ascendClassId="${spec.ascendClassId}"`,
      `nodes="${spec.nodes.join(',')}"`,
    ];
    if (spec.secondaryAscendClassId !== undefined) {
      attrParts.push(`secondaryAscendClassId="${spec.secondaryAscendClassId}"`);
    }
    if (spec.masteryEffects) {
      attrParts.push(`masteryEffects="${escapeXml(spec.masteryEffects)}"`);
    }
    if (spec.plannedNodes.length > 0) {
      attrParts.push(`poetoolkitPlannedNodes="${spec.plannedNodes.join(',')}"`);
    }

    lines.push(`\t\t<Spec ${attrParts.join(' ')}>`);
    if (spec.url) {
      lines.push(`\t\t\t<URL>${escapeXml(spec.url)}</URL>`);
    }
    const socketEntries = Object.entries(spec.sockets);
    if (socketEntries.length > 0) {
      lines.push('\t\t\t<Sockets>');
      for (const [nodeId, itemId] of socketEntries) {
        lines.push(`\t\t\t\t<Socket nodeId="${escapeXml(nodeId)}" itemId="${itemId}"/>`);
      }
      lines.push('\t\t\t</Sockets>');
    } else {
      lines.push('\t\t\t<Sockets/>');
    }
    if (spec.weaponSet1Nodes.length > 0) {
      lines.push(`\t\t\t<WeaponSet1 nodes="${spec.weaponSet1Nodes.join(',')}"/>`);
    }
    if (spec.weaponSet2Nodes.length > 0) {
      lines.push(`\t\t\t<WeaponSet2 nodes="${spec.weaponSet2Nodes.join(',')}"/>`);
    }
    for (const line of formatOverrides(spec)) lines.push(`\t\t\t${line}`);
    lines.push('\t\t</Spec>');
  }
  lines.push('\t</Tree>');

  // <Items>
  lines.push(`\t<Items activeItemSet="${doc.activeItemSetId}">`);
  for (const item of doc.items) {
    const varAttr = item.variant ? ` variant="${escapeXml(item.variant)}"` : '';
    lines.push(`\t\t<Item id="${item.id}"${varAttr}>\n${escapeXml(item.rawText.trim())}\n\t\t</Item>`);
  }
  const sets: PobItemSet[] =
    doc.itemSets.length > 0 ? doc.itemSets : [{ id: 1, title: 'Default', slots: {} }];
  for (const set of sets) {
    lines.push(`\t\t<ItemSet id="${set.id}" title="${escapeXml(set.title)}"${renderExtraAttrs(set.extraAttrs)}>`);
    const slotNames = new Set<string>([
      ...Object.keys(set.slots),
      ...Object.keys(set.activeSlots ?? {}),
    ]);
    for (const slotName of slotNames) {
      const itemId = set.slots[slotName];
      const isActive = Boolean(set.activeSlots?.[slotName]);
      const parts = [`name="${escapeXml(slotName)}"`];
      if (itemId !== undefined) parts.push(`itemId="${itemId}"`);
      if (isActive) parts.push('active="true"');
      lines.push(`\t\t\t<Slot ${parts.join(' ')}/>`);
    }
    for (const raw of set.extraXml ?? []) lines.push(`\t\t\t${raw}`);
    lines.push('\t\t</ItemSet>');
  }
  lines.push('\t</Items>');

  // <Skills>
  const activeSkillSetId = doc.activeSkillSetId ?? doc.skillSets?.[0]?.id ?? 1;
  const skillSetsToEmit: PobSkillSet[] =
    doc.skillSets && doc.skillSets.length > 0
      ? doc.skillSets.map((set) =>
          set.id === activeSkillSetId ? { ...set, skillGroups: doc.skillGroups } : set,
        )
      : [{ id: 1, title: 'Default', skillGroups: doc.skillGroups }];
  lines.push(`\t<Skills activeSkillSet="${activeSkillSetId}">`);
  for (const skillSet of skillSetsToEmit) {
    const titleAttr = skillSet.title ? ` title="${escapeXml(skillSet.title)}"` : '';
    lines.push(`\t\t<SkillSet id="${skillSet.id}"${titleAttr}>`);
    for (const group of skillSet.skillGroups) {
      const attrs = [
        `enabled="${group.enabled ? 'true' : 'false'}"`,
        `includeInFullDPS="${group.includeInFullDps ? 'true' : 'false'}"`,
        `mainActiveSkill="${group.mainActiveSkill}"`,
      ];
      if (group.slot) attrs.push(`slot="${escapeXml(group.slot)}"`);
      if (group.label) attrs.push(`label="${escapeXml(group.label)}"`);
      if (group.source) attrs.push(`source="${escapeXml(group.source)}"`);
      lines.push(`\t\t\t<Skill ${attrs.join(' ')}${renderExtraAttrs(group.extraAttrs)}>`);
      for (const gem of group.gems) {
        const gemAttrs = [
          `nameSpec="${escapeXml(gem.nameSpec)}"`,
          `level="${gem.level}"`,
          `quality="${gem.quality}"`,
          `enabled="${gem.enabled ? 'true' : 'false'}"`,
          `count="${gem.count}"`,
        ];
        if (gem.skillId) gemAttrs.push(`skillId="${escapeXml(gem.skillId)}"`);
        if (gem.gemId) gemAttrs.push(`gemId="${escapeXml(gem.gemId)}"`);
        if (gem.variantId) gemAttrs.push(`variantId="${escapeXml(gem.variantId)}"`);
        const gemTag = `\t\t\t\t<Gem ${gemAttrs.join(' ')}${renderExtraAttrs(gem.extraAttrs)}`;
        lines.push(gem.extraXml ? `${gemTag}>${gem.extraXml.join('')}</Gem>` : `${gemTag}/>`);
      }
      lines.push('\t\t\t</Skill>');
    }
    lines.push('\t\t</SkillSet>');
  }
  lines.push('\t</Skills>');

  // <Config>
  const mergedConfig: Record<string, boolean | number | string> = { ...doc.config.entries };
  mergedConfig.enemyIsBoss = doc.config.enemyIsBoss;
  if (doc.config.enemyLevel !== undefined) {
    mergedConfig.enemyLevel = doc.config.enemyLevel;
  } else {
    delete mergedConfig.enemyLevel;
  }
  const configSetId = doc.config.activeSetId ?? 1;
  lines.push(`\t<Config activeConfigSet="${configSetId}">`);
  lines.push(
    `\t\t<ConfigSet id="${configSetId}" title="${escapeXml(doc.config.activeSetTitle ?? 'Default')}">`,
  );
  for (const [k, v] of Object.entries(mergedConfig)) {
    if (typeof v === 'boolean') {
      lines.push(`\t\t\t<Input name="${escapeXml(k)}" boolean="${v ? 'true' : 'false'}"/>`);
    } else if (typeof v === 'number') {
      lines.push(`\t\t\t<Input name="${escapeXml(k)}" number="${v}"/>`);
    } else {
      lines.push(`\t\t\t<Input name="${escapeXml(k)}" string="${escapeXml(v)}"/>`);
    }
  }
  for (const raw of doc.config.activeSetXml ?? []) lines.push(`\t\t\t${raw}`);
  lines.push('\t\t</ConfigSet>');
  for (const raw of doc.config.otherSetsXml ?? []) lines.push(`\t\t${raw}`);
  lines.push('\t</Config>');

  // <Notes>
  if (doc.notes.trim()) {
    lines.push(`\t<Notes>\n${escapeXml(doc.notes)}\n\t</Notes>`);
  }

  // Preserved passthrough blocks from desktop PoB
  for (const rawBlock of doc.passthroughXml) {
    if (rawBlock.trim()) {
      lines.push(`\t${rawBlock.trim()}`);
    }
  }

  lines.push('</PathOfBuilding2>');
  return lines.join('\n');
}

/**
 * Creates a fresh, valid PoB 2 build document ready to save in SQLite or calculate in the Lua engine.
 *
 * @param options - Initial character identity, tree version, and timestamps.
 * @returns Validated {@link PobBuildDocument}.
 */
export function createBlankPobBuild(options: {
  id: string;
  name?: string;
  className?: string;
  ascendancyName?: string;
  classId?: number;
  level?: number;
  treeVersion?: string;
  startNodeId?: number;
  nowMs?: number;
}): PobBuildDocument {
  const nowMs = options.nowMs ?? Date.now();
  const className = options.className?.trim() || 'Ranger';
  const ascendancyName = options.ascendancyName?.trim() || 'None';
  const level = Math.min(100, Math.max(1, options.level ?? 1));
  const initialNodes = options.startNodeId !== undefined ? [options.startNodeId] : [];

  return PobBuildDocumentSchema.parse({
    id: options.id,
    name: options.name?.trim() || `${className} Build`,
    className,
    ascendancyName,
    level,
    notes: '',
    mainSocketGroup: 1,
    activeSpecIndex: 0,
    activeItemSetId: 1,
    treeSpecs: [
      {
        title: 'Default',
        treeVersion: options.treeVersion ?? '1_0',
        classId: options.classId ?? 0,
        ascendClassId: 0,
        nodes: initialNodes,
        plannedNodes: [],
        weaponSet1Nodes: [],
        weaponSet2Nodes: [],
        sockets: {},
        attributeChoices: {},
      },
    ],
    items: [],
    itemSets: [{ id: 1, title: 'Default', slots: {} }],
    skillGroups: [],
    config: { enemyIsBoss: 'None', entries: {} },
    passthroughXml: [],
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });
}

function safePct(before: number, after: number): number {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before <= 0) return 0;
  return Number((((after - before) / before) * 100).toFixed(2));
}

function roundDelta(diff: number): number {
  if (!Number.isFinite(diff)) return 0;
  return Number(diff.toFixed(2));
}

/**
 * Computes exact signed stat deltas between a baseline calculation and an updated calculation.
 *
 * @param before - Baseline calculation summary.
 * @param after - Post-change calculation summary.
 * @returns Signed {@link PobStatDelta} including percentage DPS/EHP changes and unmet requirements.
 */
export function computePobStatDelta(
  before: PobCalculationSummary,
  after: PobCalculationSummary,
): PobStatDelta {
  const beforeDps = before.combinedDps || before.totalDps;
  const afterDps = after.combinedDps || after.totalDps;

  return {
    dpsDelta: roundDelta(afterDps - beforeDps),
    dpsDeltaPct: safePct(beforeDps, afterDps),
    ehpDelta: roundDelta(after.ehp - before.ehp),
    ehpDeltaPct: safePct(before.ehp, after.ehp),
    lifeDelta: roundDelta(after.life - before.life),
    energyShieldDelta: roundDelta(after.energyShield - before.energyShield),
    spiritDelta: roundDelta(after.spirit - before.spirit),
    spiritUnreservedDelta: roundDelta(after.spiritUnreserved - before.spiritUnreserved),
    strDelta: roundDelta(after.str - before.str),
    dexDelta: roundDelta(after.dex - before.dex),
    intDelta: roundDelta(after.int - before.int),
    fireResDelta: roundDelta(after.fireRes - before.fireRes),
    coldResDelta: roundDelta(after.coldRes - before.coldRes),
    lightningResDelta: roundDelta(after.lightningRes - before.lightningRes),
    chaosResDelta: roundDelta(after.chaosRes - before.chaosRes),
    unmetRequirements: [...after.unmetRequirements],
  };
}
