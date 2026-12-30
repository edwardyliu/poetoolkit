import { describe, expect, it } from 'vitest';
import { parsePoE2Item } from '../item-parser/parser.js';
import { createBlankPobBuild, parsePobXml, serializePobXml } from './codec.js';
import { exportPobBuildToInGameJson } from './ingame-build-codec.js';
import { normalizeClipboardItemForPob, parsePobItemDetails } from './item-converter.js';

const wrap = (inner: string) => `<PathOfBuilding2><Build level="1"/>${inner}</PathOfBuilding2>`;

/** Shared builds and item text come from strangers. Before the fix each of these took seconds to minutes. */
describe('hostile build and item text', () => {
  const timed = (run: () => unknown) => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };

  it('parses XML with many unclosed or unmatched tags quickly', () => {
    const unmatched = wrap('<a></a>' + '</b>'.repeat(80_000));
    expect(timed(() => parsePobXml(unmatched))).toBeLessThan(1_000);
    expect(() => parsePobXml(wrap('<a>'.repeat(80_000) + '</b>'.repeat(80_000)))).toThrow('nested');
    expect(() => parsePobXml(wrap('<a/>'.repeat(260_000)))).toThrow('too many');
  });

  it('rejects oversized config and override blocks', () => {
    const block = `<CustomModifierBlock>${'a'.repeat(1_000_001)}</CustomModifierBlock>`;
    expect(() => parsePobXml(wrap(`<Config>${block}</Config>`))).toThrow();
    expect(() => parsePobXml(wrap(`<Config>${'<Placeholder/>'.repeat(501)}</Config>`))).toThrow();
    const variant = '<VariantOverride/>'.repeat(2_001);
    expect(() => parsePobXml(wrap(`<Tree><Spec><Overrides>${variant}</Overrides></Spec></Tree>`))).toThrow();
  });

  it('parses a very long attribute name quickly', () => {
    const xml = wrap(`<Items ${'a'.repeat(300_000)}/>`);
    expect(timed(() => parsePobXml(xml))).toBeLessThan(1_000);
  });

  it('still closes outer tags when an inner tag is left open', () => {
    const doc = parsePobXml('<PathOfBuilding2><Build level="42"><x></Build><Notes>hello</Notes></PathOfBuilding2>');
    expect(doc.level).toBe(42);
    expect(doc.notes).toBe('hello');
  });

  it.each([
    ['spaces', ' '.repeat(31_000)],
    ['digits', '1'.repeat(31_000)],
    ['many shorter runs', `${' '.repeat(900)}x\n`.repeat(34)],
    ['many shorter digit runs', `${'1'.repeat(900)}\n`.repeat(34)],
    ['roll ranges', `1(${'1'.repeat(890)}\n`.repeat(34)],
    ['requirements', `Requires: ${'1'.repeat(890)}\n`.repeat(34)],
    ['modifier header words', `{ ${'a '.repeat(440)}\n`.repeat(34)],
    ['modifier header dashes', `{ Modifier${' -'.repeat(440)}\n`.repeat(34)],
  ])('parses item text with long runs of %s quickly', (_name, run) => {
    const text = `Item Class: Rings\nRarity: Rare\nFoo\nGold Ring\n--------\nItem Level: 80\n--------\na${run}x\n+50 to maximum Life`;
    const ms = timed(() => {
      expect(JSON.stringify(parsePobItemDetails(text))).toContain('maximum Life');
      expect(normalizeClipboardItemForPob(text)).toContain('maximum Life');
      expect(parsePoE2Item(text)?.name).toBe('Foo');
    });
    expect(ms).toBeLessThan(250);
  });

  it('exports a build with a very long item line to a .build file quickly', () => {
    const rawText = `Rarity: Rare\nFoo\nGold Ring\ncorrupted${' '.repeat(31_000)}x\n+50 to maximum Life`;
    const blank = createBlankPobBuild({ id: 'shared' });
    const doc = {
      ...blank,
      items: [{ id: 1, name: 'Foo', baseType: 'Gold Ring', rarity: 'Rare' as const, rawText }],
      itemSets: blank.itemSets.map((set) => ({ ...set, slots: { 'Ring 1': 1 } })),
    };
    let json = '';
    expect(timed(() => { json = JSON.stringify(exportPobBuildToInGameJson(doc, {})); })).toBeLessThan(250);
    expect(json).toContain('maximum Life');
  });

  const gemWith = (attrs: string, children = '') =>
    wrap(`<Skills><Skill><Gem nameSpec="Spark" ${attrs}>${children}</Gem></Skill></Skills>`);

  it('drops kept attributes whose name could replace another field', () => {
    // Upstream's XML reader takes the letters before "=", so it would read x-level as level.
    const doc = parsePobXml(
      gemWith('level="5" x-level="40" a.level="40" constructor="1" toString="1" __proto__="1" skillPart="2"'),
    );
    expect(doc.skillGroups[0].gems[0].extraAttrs).toEqual({ skillPart: '2' });
  });

  it('escapes and balances kept XML', () => {
    const note = `note='"/&gt;&lt;Gem nameSpec="Evil"/&gt;'`;
    const child = `<a b='"'>x</SkillSet><open></a><c>&lt;Skill/&gt;</c>`;
    const xml = serializePobXml(parsePobXml(gemWith(note, child)));
    expect(xml.match(/<Gem /g)).toHaveLength(1);
    expect(xml).toContain('<a b="&quot;">x<open/></a><c>&lt;Skill/&gt;</c></Gem>');
    expect(xml.match(/<\/SkillSet>/g)).toHaveLength(1);
    expect(serializePobXml(parsePobXml(xml))).toBe(xml);
  });

  it('rejects oversized kept data quickly', () => {
    const many = Array.from({ length: 200_000 }, (_, i) => `a${i}="1"`).join(' ');
    const deep = '<x>'.repeat(200) + `<y/>${"'".repeat(1_000_000)}` + '</x>'.repeat(200);
    const hostile = [
      gemWith(many),
      gemWith(`note="${'x'.repeat(10_001)}"`),
      gemWith(`${'n'.repeat(300_000)}="1"`),
      gemWith('', '<StatSetIndex/>'.repeat(501)),
      gemWith('', '<StatSetIndex/>'.repeat(200_000)),
      gemWith('', deep),
      wrap(`<Skills><Skill>${`<Gem nameSpec="S" ${many.slice(0, 900)}/>`.repeat(10_000)}</Skill></Skills>`),
      `<PathOfBuilding2><Build>${'<Spectre id="x"/>'.repeat(100_000)}</Build></PathOfBuilding2>`,
    ];
    for (const xml of hostile) {
      expect(timed(() => expect(() => parsePobXml(xml)).toThrow())).toBeLessThan(1_000);
    }
  });
});
