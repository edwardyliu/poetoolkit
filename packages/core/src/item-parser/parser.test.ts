import { describe, expect, it } from 'vitest';
import { parsePoE2Item, isPoEItemClipboard } from './parser.js';
import { POE2_SAMPLE_ITEMS } from './samples.js';

describe('parsePoE2Item', () => {
  it('parses an advanced Ctrl+Alt+C Rare Bow with tiers, ranges, tags, rune, implicit, and pDPS', () => {
    const bowSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'rare-dualstring-bow')!;
    expect(isPoEItemClipboard(bowSample.clipboardText)).toBe(true);

    const parsed = parsePoE2Item(bowSample.clipboardText);
    expect(parsed).not.toBeNull();
    expect(parsed!.isAdvancedCopy).toBe(true);
    expect(parsed!.itemClass).toBe('Bows');
    expect(parsed!.rarity).toBe('Rare');
    expect(parsed!.name).toBe('Doom Volley');
    expect(parsed!.baseType).toBe('Dualstring Bow');
    expect(parsed!.quality).toBe(20);
    expect(parsed!.itemLevel).toBe(81);
    expect(parsed!.socketsCount).toBe(2);
    expect(parsed!.requirements).toEqual({ level: 65, dex: 148 });
    expect(parsed!.weapon?.physicalDps).toBe(200.2);
    expect(parsed!.weapon?.totalDps).toBe(200.2);
    expect(parsed!.weapon?.critChance).toBe(6.8);

    const runeMod = parsed!.mods.find((m) => m.origin === 'rune');
    expect(runeMod?.displayText).toBe('40% increased Physical Damage');

    const implicitMod = parsed!.mods.find((m) => m.origin === 'implicit');
    expect(implicitMod?.displayText).toBe('Bow Attacks fire an additional Arrow');

    const flaringMod = parsed!.mods.find((m) => m.affixName === 'Flaring');
    expect(flaringMod).toBeDefined();
    expect(flaringMod!.affixType).toBe('prefix');
    expect(flaringMod!.tier).toBe(2);
    expect(flaringMod!.tags).toEqual(['Damage', 'Physical', 'Attack']);
    expect(flaringMod!.values).toEqual([
      { value: 24, min: 21, max: 28 },
      { value: 48, min: 42, max: 55 },
    ]);
    expect(flaringMod!.template).toBe('Adds # to # Physical Damage');
  });

  it('parses a Unique item while stripping flavour text', () => {
    const uniqueSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'unique-ingenuity')!;
    const parsed = parsePoE2Item(uniqueSample.clipboardText)!;
    expect(parsed.rarity).toBe('Unique');
    expect(parsed.name).toBe('Ingenuity');
    expect(parsed.baseType).toBe('Utility Belt');
    expect(parsed.mods.length).toBe(2);
    expect(parsed.mods.some((m) => m.displayText.includes('craftsmanship'))).toBe(false);
    expect(parsed.mods[1].values[0]).toEqual({ value: 74, min: 40, max: 80 });
  });

  it('parses a Rare Tier 15 Waystone (plain Ctrl+C format)', () => {
    const wsSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'waystone-t15')!;
    const parsed = parsePoE2Item(wsSample.clipboardText)!;
    expect(parsed.isAdvancedCopy).toBe(false);
    expect(parsed.itemClass).toBe('Waystones');
    expect(parsed.waystone?.tier).toBe(15);
    expect(parsed.waystone?.waystoneDropChance).toBe(285);
    expect(parsed.waystone?.itemRarity).toBe(94);
    expect(parsed.waystone?.packSize).toBe(32);
    expect(parsed.mods.length).toBe(6);
  });

  it('strips Magic prefixes, suffixes, and Superior prefix to resolve true baseType', () => {
    const magicSceptre = POE2_SAMPLE_ITEMS.find((s) => s.id === 'magic-sceptre')!;
    const parsedAdv = parsePoE2Item(magicSceptre.clipboardText)!;
    expect(parsedAdv.rarity).toBe('Magic');
    expect(parsedAdv.name).toBe("Taskmaster's Rattling Sceptre");
    expect(parsedAdv.baseType).toBe('Rattling Sceptre');

    // Also test plain Ctrl+C (no Ctrl+Alt+C affix headers) with Superior + prefix + suffix
    const plainMagic = `Item Class: Sceptres
Rarity: Magic
Superior Taskmaster's Rattling Sceptre of the Tempest
--------
Spirit: 100
--------
Item Level: 44
--------
Minions deal 44% increased Damage
+22% to Lightning Resistance`;
    const parsedPlain = parsePoE2Item(plainMagic)!;
    expect(parsedPlain.baseType).toBe('Rattling Sceptre');

    // Ctrl+Alt+C with both non-possessive prefix and suffix headers
    const advBothAffixes = `Item Class: Sceptres
Rarity: Magic
Heavy Rattling Sceptre of Skill
--------
{ Prefix Modifier "Heavy" (Tier: 2) — Damage }
50% increased Damage
{ Suffix Modifier "of Skill" (Tier: 3) — Gem }
+1 to Level of all Minion Skills`;
    const parsedBoth = parsePoE2Item(advBothAffixes)!;
    expect(parsedBoth.baseType).toBe('Rattling Sceptre');
  });

  it('parses Stackable Currency stack size', () => {
    const divine = POE2_SAMPLE_ITEMS.find((s) => s.id === 'divine-orb')!;
    const parsed = parsePoE2Item(divine.clipboardText)!;
    expect(parsed.rarity).toBe('Currency');
    expect(parsed.name).toBe('Divine Orb');
    expect(parsed.stackSize).toBe(4);
    expect(parsed.maxStackSize).toBe(20);
  });

  it('parses elemental/chaos weapons, defences, inline requirements, flags, and mod origins', () => {
    const complexItem = `Item Class: Body Armours
Rarity: Rare
Aegis Shroud
Expert Waxed Jacket
--------
Armour: 420 (augmented)
Evasion Rating: 510 (augmented)
Energy Shield: 185 (augmented)
Block chance: 22%
Spirit: 45
Elemental Damage: 12-30 (augmented), 10-20 (augmented)
Chaos Damage: 5-15
Attacks per Second: 1.50
Item Quantity: +12%
Revives Available: 3
Area Level: 80
Gem Level: 19
--------
Requirements:
Level: 72, Str: 44, Dex: 96, Int: 60
--------
{ Enchant Modifier "Anointed" — Speed }
10% increased Skill Speed (enchant)
{ Implicit Modifier "Vaal" — Life }
+25 to maximum Life (implicit)
{ Rune Modifier "Soul" — Spirit }
+15 to Spirit
{ Prefix Modifier "Prime" (Tier: 1) — Life }
+110(100-119) to maximum Life (fractured)
(Reminder text in parentheses)
+14% to Chaos Resistance (desecrated)
+8% to Cold Resistance (crafted)
--------
Corrupted
--------
Mirrored
--------
Unidentified
--------
Note: ~price 10 divine`;

    const parsed = parsePoE2Item(complexItem)!;
    expect(parsed.defences).toEqual({
      armour: 420,
      evasion: 510,
      energyShield: 185,
      blockChance: 22,
      spirit: 45,
    });
    expect(parsed.weapon?.elementalDps).toBe(54);
    expect(parsed.weapon?.chaosDps).toBe(15);
    expect(parsed.weapon?.totalDps).toBe(69);
    expect(parsed.waystone).toEqual({ itemQuantity: 12, revivesAvailable: 3 });
    expect(parsed.areaLevel).toBe(80);
    expect(parsed.gemLevel).toBe(19);
    expect(parsed.requirements).toEqual({ level: 72, str: 44, dex: 96, int: 60 });
    expect(parsed.corrupted).toBe(true);
    expect(parsed.mirrored).toBe(true);
    expect(parsed.unidentified).toBe(true);
    expect(parsed.mods.map((m) => m.origin)).toEqual([
      'enchant',
      'implicit',
      'rune',
      'fractured',
      'desecrated',
      'crafted',
    ]);
  });

  it('handles Gem items, missing header titles, and invalid non-PoE clipboard text', () => {
    const gem = `Item Class: Skill Gems
Rarity: Gem
Lightning Arrow
--------
Level: 20
Quality: +20%
--------
Fires a charged arrow that chains lightning.`;
    const parsedGem = parsePoE2Item(gem)!;
    expect(parsedGem.rarity).toBe('Gem');
    expect(parsedGem.gemLevel).toBe(20);
    expect(parsedGem.mods).toEqual([]);

    const missingName = `Item Class: Rings\nRarity: UnknownType\n--------\nCorrupted`;
    const parsedMissing = parsePoE2Item(missingName)!;
    expect(parsedMissing.rarity).toBe('Unknown');
    expect(parsedMissing.parseWarnings.length).toBe(1);

    expect(parsePoE2Item('Hello world from browser')).toBeNull();
    expect(isPoEItemClipboard('')).toBe(false);
  });

  it('reads headers of unique, fractured, desecrated, crafted, and enhancement modifiers', () => {
    const parsed = parsePoE2Item(`Item Class: Rings
Rarity: Rare
Dread Band
Ruby Ring
--------
{ Corruption Enhancement — Attribute }
+10 to Strength
--------
{ Implicit Modifier — Fire }
+25(20-30)% to Fire Resistance
{ Unique Modifier — Life }
+50 to maximum Life
{ Fractured Prefix Modifier "Hale" (Tier: 3) — Life }
+60(50-69) to maximum Life
{ Desecrated Suffix Modifier "of Doom" (Tier: 1) }
+5 to Dexterity
{ Master Crafted Suffix Modifier "of Craft" (Rank: 2) — Mana, Attack }
+7 to Intelligence
{crafted}+8 to Modifier}`)!;
    expect(parsed.mods.map((m) => [m.rawText, m.affixType, m.origin, m.affixName, m.tier])).toEqual([
      ['+10 to Strength', 'enchant', 'enchant', undefined, undefined],
      ['+25(20-30)% to Fire Resistance', 'implicit', 'implicit', undefined, undefined],
      ['+50 to maximum Life', 'unknown', 'explicit', undefined, undefined],
      ['+60(50-69) to maximum Life', 'prefix', 'fractured', 'Hale', 3],
      ['+5 to Dexterity', 'suffix', 'desecrated', 'of Doom', 1],
      ['+7 to Intelligence', 'suffix', 'crafted', 'of Craft', undefined],
      ['{crafted}+8 to Modifier}', 'suffix', 'crafted', 'of Craft', undefined],
    ]);
    expect(parsed.mods[5].tags).toEqual(['Mana', 'Attack']);
  });

  it('reads one-line requirements and adds single-element damage to the DPS', () => {
    const parsed = parsePoE2Item(`Item Class: Bows
Rarity: Rare
Doom Volley
Dualstring Bow
--------
Physical Damage: 40-100
Fire Damage: 10-20 (augmented)
Cold Damage: 1-3
Elemental Damage: 2-4 (augmented)
Attacks per Second: 1.20
--------
Requires: Level 65, 160 (unmet) Dex, 40 Str
--------
Item Level: 80`)!;
    expect(parsed.requirements).toEqual({ level: 65, dex: 160, str: 40 });
    expect(parsed.mods).toEqual([]);
    expect(parsed.weapon).toMatchObject({ elementalMin: 13, elementalMax: 27, elementalDps: 24, totalDps: 108 });
  });

  it('parses negative roll ranges', () => {
    const parsed = parsePoE2Item(
      'Item Class: Rings\nRarity: Rare\nA\nGold Ring\n--------\n-12(-15--10)% to Fire Resistance',
    )!;
    expect(parsed.mods[0]).toMatchObject({
      displayText: '-12% to Fire Resistance',
      template: '#% to Fire Resistance',
      values: [{ value: -12, min: -15, max: -10 }],
    });
  });

  it('does not look up a rarity on the object prototype', () => {
    const parsed = parsePoE2Item('Item Class: Rings\nRarity: constructor\nA\nGold Ring\n--------\nCorrupted')!;
    expect(parsed.rarity).toBe('Unknown');
  });

  it.each([
    '',
    '\n--------\nCorrupted',
    '\n--------\nCorrupted\n--------\nNote: ~price 1 divine',
    '\n--------\nTwice Corrupted',
    '\n--------\nSanctified',
  ])(
    'skips the flavour text of a Unique followed by %j',
    (footer) => {
      const item = parsePoE2Item(
        `Item Class: Amulets\nRarity: Unique\nIgnis\nGold Amulet\n--------\nItem Level: 80\n--------\n+50 to maximum Life\n--------\nA man's soul rules\nfrom a cavern of bone.${footer}`,
      )!;
      expect(item.mods.map((m) => m.displayText)).toEqual(['+50 to maximum Life']);
    },
  );

  it('reads Twice Corrupted and Sanctified as a status, not as a modifier', () => {
    const parse = (status: string) =>
      parsePoE2Item(`Item Class: Rings\nRarity: Rare\nDoom Loop\nGold Ring\n--------\n+50 to maximum Life\n--------\n${status}`)!;
    expect(parse('Twice Corrupted')).toMatchObject({ corrupted: true, sanctified: false, mods: [{ displayText: '+50 to maximum Life' }] });
    expect(parse('Sanctified')).toMatchObject({ corrupted: false, sanctified: true, mods: [{ displayText: '+50 to maximum Life' }] });
    expect(parse('Sanctified').mods).toHaveLength(1);
    expect(parse('Twice Corrupted\nSanctified')).toMatchObject({ corrupted: true, sanctified: true });
  });

  it('keeps the last modifier section of a corrupted Unique', () => {
    const item = parsePoE2Item(
      'Item Class: Amulets\nRarity: Unique\nIgnis\nGold Amulet\n--------\nItem Level: 80\n--------\n+50 to maximum Life\n--------\nCorrupted',
    )!;
    expect(item.mods).toHaveLength(1);
  });

  it('drops the unscalable marker so the modifier matches its trade stat', () => {
    const item = parsePoE2Item(
      'Item Class: Rings\nRarity: Rare\nDoom Loop\nGold Ring\n--------\nCannot be Frozen — Unscalable Value (implicit)\n--------\nCannot be Shocked - Unscalable Value',
    )!;
    expect(item.mods.map((m) => [m.template, m.origin])).toEqual([
      ['Cannot be Frozen', 'implicit'],
      ['Cannot be Shocked', 'explicit'],
    ]);
    expect(item.mods[0].rawText).toContain('Unscalable Value');
  });

  it('reads catalyst quality as quality, not as a modifier', () => {
    const item = parsePoE2Item(
      'Item Class: Rings\nRarity: Rare\nDoom Loop\nGold Ring\n--------\nQuality (Life Modifiers): +20% (augmented)\n--------\n+50 to maximum Life',
    )!;
    expect(item.quality).toBe(20);
    expect(item.mods.map((m) => m.displayText)).toEqual(['+50 to maximum Life']);
  });

  it('reads the name of an item the character cannot use', () => {
    const warning = 'You cannot use this item. Its stats will be ignored';
    const rest = 'Physical Damage: 10-20\nAttacks per Second: 1.2\n--------\nItem Level: 80\n--------\n+3 to Level of all Projectile Skills';
    const text = (head: string) => `Item Class: Bows\nRarity: Rare\n${head}Doom Fletch\nDualstring Bow\n--------\n${rest}`;
    const unusable = parsePoE2Item(text(`${warning}\n--------\n`))!;
    expect(unusable).toMatchObject({ name: 'Doom Fletch', baseType: 'Dualstring Bow', itemLevel: 80 });
    expect({ ...unusable, rawText: '' }).toEqual({ ...parsePoE2Item(text(''))!, rawText: '' });

    // A warning below the name must not pull the next section into the header
    const below = parsePoE2Item(text('').replace('Dualstring Bow\n', `Dualstring Bow\n${warning}\n`))!;
    expect({ ...below, rawText: '' }).toEqual({ ...unusable, rawText: '' });
  });
});
