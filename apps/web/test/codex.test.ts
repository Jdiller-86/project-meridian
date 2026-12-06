import { describe, expect, it } from 'vitest';
import { SCENARIOS, UNIT_LIST, UNITS_BY_ID, RESOURCE_LIST, TECH_LIST, TERRAIN_LIST } from '@meridian/content';
import { articleKey, entries, unlocks } from '../src/ui/codexEntries.js';

/** Governments whose emblems have not been painted yet. Remove an id once its emblem ships. */
const PENDING_GOVERNMENT_ART = ['court_of_patrons', 'constitutional_monarchy', 'cultural_commonwealth'];

describe('Codex references', () => {
  it('teaches the live objectives and first orders of every scenario', () => {
    const article = entries.get('mechanics/scenarios')!;
    for (const scenario of SCENARIOS) {
      const section = article.sections!.find(([name]) => name === scenario.name)?.[1];
      expect(section).toContain(scenario.hint);
      for (const goal of scenario.goals) expect(section).toContain(goal.label);
    }
  });
  it('explains every research choice and the effect and adoption of each government', () => {
    for (const tech of TECH_LIST) {
      expect(entries.get('techs/' + tech.id)?.description).toBe(tech.description);
      expect(tech.description.length).toBeGreaterThan(45);
      for (const g of tech.governments ?? []) {
        const article = entries.get(articleKey('unlocks/' + g.id))!;
        expect([...entries.values()].filter(e => e.name === g.name)).toEqual([article]);
        expect([article.description, ...(article.sections?.flat() ?? [])].join(' ')).toContain(g.amount + ' extra ' + g.yieldType);
        expect(article.sections?.flat().join(' ')).toContain('Adopt');
      }
    }
  });
  it('explains the purpose and field orders of every unit', () => {
    for (const unit of Object.values(UNITS_BY_ID)) {
      const entry = entries.get('units/' + unit.id)!;
      expect(entry.description).toBe(unit.role);
      if (unit.refitOf) {
        expect(entry.image).toBe(entries.get('units/' + unit.refitOf)!.image);
        expect(unlocks.get(unit.unlockTech!)).toContain(entry.key);
        expect(entry.sections).toContainEqual(['Upgrade path', 'This is the final field refit.']);
      } else {
        const next = UNITS_BY_ID[unit.upgradesTo!]!;
        expect(entry.sections?.find(([label]) => label === 'Upgrade path')?.[1]).toContain(unit.name + ' → ' + next.name);
      }
      expect(entry.sections).toContainEqual(['In the field', unit.special]);
    }
    for (const tech of TECH_LIST)
      expect(entries.get('techs/' + tech.id)!.sections).toContainEqual(['When to research', tech.purpose]);
  });
  it('resolves every article link, including later-era resource references', () => {
    for (const entry of entries.values())
      for (const group of entry.links)
        for (const key of group.keys) expect(entries.has(key), entry.name + ' → ' + key).toBe(true);
  });
  it('resolves every research reward and keeps the article free of self-links', () => {
    for (const tech of TECH_LIST) {
      const keys = unlocks.get(tech.id)!;
      for (const id of tech.unlocks) {
        const key = keys.find((k) => k.endsWith('/' + id));
        expect(key, tech.id + ' → ' + id).toBeDefined();
        if (key === 'techs/' + tech.id) expect(tech.governments?.some(g => g.id === id)).toBe(true);
      }
      const article = entries.get('techs/' + tech.id)!;
      expect(article.links.flatMap(group => group.keys)).not.toContain(article.key);
    }
  });
});

it('has a distinct, shipped illustration for every civilization starting wonder', async () => {
  const { CIV_LIST } = await import('@meridian/content');
  const { existsSync } = await import('node:fs');
  for (const civ of CIV_LIST) {
    const wonders = civ.effects.startingWonders ?? [];
    const images = wonders.map(name => entries.get('wonders/' + name)!.image);
    expect(new Set(images).size).toBe(wonders.length);
    for (const image of images) expect(existsSync(new URL('../public' + image, import.meta.url))).toBe(true);
  }
});

it('uses the same leader painting in the Codex and diplomacy for every civilization', async () => {
  const { CIV_LIST } = await import('@meridian/content');
  const { existsSync } = await import('node:fs');
  for (const civ of CIV_LIST) {
    const image = entries.get('civs/' + civ.id)!.image;
    expect(image).toBe('/assets/diplomacy/' + civ.id + '.webp');
    expect(existsSync(new URL('../public' + image, import.meta.url))).toBe(true);
  }
});

it('shows a shipped map painting for each terrain article', async () => {
  const { existsSync } = await import('node:fs');
  for (const terrain of TERRAIN_LIST) {
    const portrait = entries.get('terrain/' + terrain.id)!.image;
    expect(portrait).toBe('/assets/terrain_connected/portraits/' + terrain.id + '.png');
    expect(existsSync(new URL('../public' + portrait, import.meta.url))).toBe(true);
  }
});

it('ships a distinct army portrait and all twelve formation frames for each combat unit', async () => {
  const { UNIT_LIST } = await import('@meridian/content');
  const { unitPortrait } = await import('../src/ui/unitArt.js');
  const { existsSync, readFileSync } = await import('node:fs');
  const root = new URL('../public/', import.meta.url);
  const atlas = JSON.parse(readFileSync(new URL('assets/armies/atlas.json', root), 'utf8'));
  expect(existsSync(new URL('assets/armies/' + atlas.meta.image, root))).toBe(true);
  for (const { id } of UNIT_LIST.filter(unit => unit.attack > 0)) {
    expect(unitPortrait(id, true)).not.toBe(unitPortrait(id));
    expect(existsSync(new URL(unitPortrait(id, true).slice(1), root))).toBe(true);
    for (const pose of ['idle', 'move', 'attack'])
      for (const dir of ['ne', 'nw', 'se', 'sw'])
        expect(atlas.frames).toHaveProperty([id + '_' + pose + '_' + dir + '.png']);
  }
});

it('uses a distinct shipped map illustration for every Codex resource', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const root = new URL('../public/assets/landmarks/', import.meta.url);
  const atlas = JSON.parse(readFileSync(new URL('atlas.json', root), 'utf8'));
  for (const resource of RESOURCE_LIST) {
    const name = (resource.id === 'iron' ? 'iron_mine' : resource.id) + '.png';
    expect(atlas.frames).toHaveProperty([name]);
    expect(existsSync(new URL('frames/' + name, root))).toBe(true);
    expect(entries.get('resources/' + resource.id)!.image).toBe('/assets/landmarks/frames/' + name);
  }
});

it('ships each research medallion and all twelve medieval unit poses', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const asset = (path: string) => new URL('../public' + path, import.meta.url);
  for (const tech of TECH_LIST) {
    const image = entries.get('techs/' + tech.id)!.image;
    const medallion = '/assets/ui/techs/frames/' + tech.id + '.png';
    expect(existsSync(asset(medallion)), medallion).toBe(true);
    expect(image).toBe(tech.governments?.some(g => g.id === tech.id) ? '/assets/governments/' + tech.id + '.webp' : medallion);
    expect(existsSync(asset(image)), image).toBe(true);
    for (const g of tech.governments ?? []) {
      // The cultural governments await their emblems; until then they show their civic's medallion.
      if (PENDING_GOVERNMENT_ART.includes(g.id)) {
        expect(g.art, g.id).toBeUndefined();
        expect(entries.get(articleKey('unlocks/' + g.id))!.image).toBe(medallion);
        continue;
      }
      const emblem = '/assets/governments/' + g.id + '.webp';
      expect(entries.get(articleKey('unlocks/' + g.id))!.image).toBe(emblem);
      expect(existsSync(asset(emblem)), emblem).toBe(true);
    }
  }
  for (const unit of ['knight', 'pikeman', 'catapult', 'caravel']) {
    const atlas = JSON.parse(readFileSync(asset('/assets/units/' + unit + '/atlas.json'), 'utf8'));
    for (const pose of ['idle', 'move', 'attack']) {
      for (const facing of ['ne', 'nw', 'se', 'sw']) {
        expect(atlas.frames).toHaveProperty([pose + '_' + facing + '.png']);
      }
    }
  }
});

it('resolves every unit portrait, direction, and city era from the shipped atlases', async () => {
  const { UNIT_LIST } = await import('@meridian/content');
  const { unitPortrait } = await import('../src/ui/unitArt.js');
  const { readFileSync, existsSync } = await import('node:fs');
  const asset = (path: string) => new URL('../public' + path, import.meta.url);
  for (const unit of UNIT_LIST) {
    const sheet = JSON.parse(
      readFileSync(asset('/assets/units/' + unit.id + '/atlas.json'), 'utf8'),
    );
    for (const action of ['idle', 'move', unit.id === 'settler' ? 'found' : 'attack'])
      for (const dir of ['nw', 'ne', 'sw', 'se'])
        expect(sheet.frames).toHaveProperty([action + '_' + dir + '.png']);
    expect(entries.get('units/' + unit.id)!.image).toBe(unitPortrait(unit.id));
    expect(existsSync(asset(unitPortrait(unit.id)))).toBe(true);
  }
  expect(new Set(UNIT_LIST.map(({ id }) => unitPortrait(id))).size).toBe(UNIT_LIST.length);
  const cities = JSON.parse(readFileSync(asset('/assets/cities/atlas.json'), 'utf8'));
  for (const era of [1, 2, 3, 4]) {
    for (const suffix of ['', '_b', '_town', '_town_b']) {
      const frame = cities.frames[`city_era_${era}${suffix}.png`];
      expect(frame.anchor.x).toBeGreaterThan(0);
      expect(frame.anchor.x).toBeLessThan(1);
      expect(frame.diamondWidth).toBeGreaterThanOrEqual(frame.sourceSize.w);
      expect(frame.anchor.y).toBeGreaterThan(0);
      expect(frame.anchor.y).toBeLessThan(1);
      expect(frame.chimney.x).toBeGreaterThanOrEqual(0);
      expect(frame.chimney.x).toBeLessThan(frame.sourceSize.w);
      expect(frame.chimney.y).toBeGreaterThanOrEqual(0);
      expect(frame.chimney.y).toBeLessThan(frame.sourceSize.h);
    }
    expect(existsSync(asset(entries.get('buildings/city_era_' + era)!.image))).toBe(true);
  }
});
