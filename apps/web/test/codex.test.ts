import { describe, expect, it } from 'vitest';
import { TECH_LIST } from '@meridian/content';
import { entries, unlocks } from '../src/ui/codexEntries.js';

describe('Codex references', () => {
  it('resolves every article link, including later-era resource references', () => {
    for (const entry of entries.values())
      for (const group of entry.links)
        for (const key of group.keys) expect(entries.has(key), entry.name + ' → ' + key).toBe(true);
  });
  it('links every research card to its distinct unlock entries', () => {
    for (const tech of TECH_LIST) {
      const keys = unlocks.get(tech.id)!;
      for (const id of tech.unlocks) {
        const key = keys.find((k) => k.endsWith('/' + id));
        expect(key, tech.id + ' → ' + id).toBeDefined();
        expect(key).not.toBe('techs/' + tech.id);
      }
    }
  });
});

it('ships each research medallion and all twelve medieval unit poses', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const asset = (path: string) => new URL('../public' + path, import.meta.url);
  for (const tech of TECH_LIST) {
    const image = entries.get('techs/' + tech.id)!.image;
    expect(image).toBe('/assets/ui/techs/frames/' + tech.id + '.png');
    expect(existsSync(asset(image)), image).toBe(true);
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

it('resolves all 18 unit portraits, directions, and four city eras from the shipped atlases', async () => {
  const { UNIT_LIST } = await import('@meridian/content');
  const { sheetFor, unitPortrait, unitTint } = await import('../src/ui/unitArt.js');
  const { readFileSync, existsSync } = await import('node:fs');
  const asset = (path: string) => new URL('../public' + path, import.meta.url);
  expect(UNIT_LIST).toHaveLength(18);
  for (const unit of UNIT_LIST) {
    const sheet = JSON.parse(
      readFileSync(asset('/assets/units/' + sheetFor(unit.id) + '/atlas.json'), 'utf8'),
    );
    for (const action of ['idle', 'move', unit.id === 'settler' ? 'found' : 'attack'])
      for (const dir of ['nw', 'ne', 'sw', 'se'])
        expect(sheet.frames).toHaveProperty([action + '_' + dir + '.png']);
    expect(entries.get('units/' + unit.id)!.image).toBe(unitPortrait(unit.id));
    expect(existsSync(asset(unitPortrait(unit.id)))).toBe(true);
  }
  expect(new Set(['musketman', 'rifleman', 'infantry'].map(unitTint)).size).toBe(3);
  const cities = JSON.parse(readFileSync(asset('/assets/cities/atlas.json'), 'utf8'));
  for (const era of [1, 2, 3, 4]) {
    expect(cities.frames).toHaveProperty(['city_era_' + era + '.png']);
    expect(existsSync(asset(entries.get('buildings/city_era_' + era)!.image))).toBe(true);
  }
});
