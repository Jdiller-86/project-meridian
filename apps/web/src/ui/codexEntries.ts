import { unitPortrait } from './unitArt.js';
import { mechanicsGuides } from './mechanicsGuides.js';
import {
  BUILDING_LIST,
  CIV_LIST,
  RESOURCE_LIST,
  TECH_LIST,
  TERRAIN_LIST,
  UNIT_LIST,
} from '@meridian/content';

export const eras = ['Ancient', 'Medieval', 'Industrial', 'Modern'] as const;
export const categories = {
  mechanics: 'Game mechanics',
  units: 'Units',
  buildings: 'Buildings',
  techs: 'Technologies',
  terrain: 'Terrain & resources',
  civs: 'Civilizations',
};
export type Category = keyof typeof categories;
export function art(set: string, id: string) {
  return '/assets/ui/' + set + '/frames/' + id + '.png';
}
const title = (id: string) =>
  id
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
export const techKey = (id: string) => 'techs/' + id;

interface LinkGroup {
  label: string;
  keys: string[];
}
export interface CodexEntry {
  key: string;
  category: Category;
  name: string;
  kind: string;
  image: string;
  description: string;
  sections?: [string, string][];
  facts: [string, string][];
  links: LinkGroup[];
}
export const entries = new Map<string, CodexEntry>();
const byId = (group: string, ids: string[]) => ids.map((id) => group + '/' + id);
const group = (label: string, keys: string[]): LinkGroup => ({ label, keys });
const facts = (values: Record<string, string | number | undefined>): [string, string][] =>
  Object.entries(values)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => [k, String(v)]);
function add(entry: CodexEntry) {
  entries.set(entry.key, entry);
}

for (const guide of mechanicsGuides) {
  add({
    key: 'mechanics/' + guide.id,
    category: 'mechanics',
    name: guide.name,
    kind: categories.mechanics,
    image: art(...guide.illustration),
    description: guide.introduction,
    sections: guide.sections,
    facts: [],
    links: [group('Related reading', guide.related)],
  });
}

for (const u of UNIT_LIST)
  add({
    key: 'units/' + u.id,
    category: 'units',
    name: u.name,
    kind: eras[u.era - 1] + ' unit',
    image: unitPortrait(u.id),
    description: [u.role, u.special].filter(Boolean).join('. '),
    facts: facts({
      Attack: u.attack,
      Defense: u.defense,
      Movement: u.move,
      Production: u.cost,
      Domain: title(u.domain),
      'Attacks per turn': u.attacksPerTurn,
      'Ignores walls': u.ignoresWalls ? 'Yes' : undefined,
      'Coastal support': u.coastalSupport ? '+' + u.coastalSupport * 100 + '%' : undefined,
      'City attack bonus': u.cityAttackBonus ? '+' + u.cityAttackBonus * 100 + '%' : undefined,
      'Cargo capacity': u.cargoCapacity,
      'Can found cities': u.canFoundCity ? 'Yes' : undefined,
    }),
    links: [
      group('Required technology', u.unlockTech ? [techKey(u.unlockTech)] : []),
      group('Required resources', byId('resources', u.requiredResources)),
    ],
  });
for (const [index, era] of eras.entries()) {
  add({
    key: 'buildings/city_era_' + (index + 1),
    category: 'buildings',
    name: era + ' city',
    kind: 'City architecture',
    image: '/assets/cities/frames/city_era_' + (index + 1) + '.png',
    description: 'Cities display this architecture when their owner reaches the ' + era + ' era.',
    facts: [],
    links: [],
  });
}
for (const b of BUILDING_LIST)
  add({
    key: 'buildings/' + b.id,
    category: 'buildings',
    name: b.name,
    kind: eras[b.era - 1] + ' ' + b.kind,
    image: art('codex', 'cat_buildings'),
    description: b.description,
    facts: facts({
      [b.id === 'world_bank' ? 'Construction turns' : 'Production']: b.cost,
      'Gold upkeep': b.maintenance,
    }),
    links: [group('Required technology', b.unlockTech ? [techKey(b.unlockTech)] : [])],
  });
for (const t of TERRAIN_LIST) {
  add({
    key: 'terrain/' + t.id,
    category: 'terrain',
    name: t.name,
    kind: 'Terrain',
    image: '/assets/terrain_connected/portraits/' + t.id + '.png',
    description: t.notes,
    facts: facts({
      Food: t.food,
      Production: t.prod,
      Trade: t.trade,
      Domain: title(t.domain),
      'Movement cost': t.passable ? (t.moveCost ?? '—') : 'Impassable',
      'Defense bonus': 100 * t.defenseBonus + '%',
    }),
    links: [
      group(
        'Local resources',
        byId(
          'resources',
          RESOURCE_LIST.filter((r) => r.validTerrains.includes(t.id)).map((r) => r.id),
        ),
      ),
    ],
  });
}
for (const r of RESOURCE_LIST) {
  add({
    key: 'resources/' + r.id,
    category: 'terrain',
    name: r.name,
    kind: title(r.category) + ' resource',
    image: '/assets/landmarks/frames/' + (r.id === 'iron' ? 'iron_mine' : r.id) + '.png',
    description: '',
    facts: facts({
      'Bonus food': r.bonusYields.food ?? 0,
      'Bonus production': r.bonusYields.prod ?? 0,
      'Bonus trade': r.bonusYields.trade ?? 0,
      Happiness: r.happiness ?? 0,
    }),
    links: [
      group('Revealed by', r.revealTech ? [techKey(r.revealTech)] : []),
      group(
        'Required by',
        byId(
          'units',
          UNIT_LIST.filter((u) => u.requiredResources.includes(r.id)).map((u) => u.id),
        ),
      ),
      group('Found on', byId('terrain', r.validTerrains)),
    ],
  });
}
for (const c of CIV_LIST)
  add({
    key: 'civs/' + c.id,
    category: 'civs',
    name: c.name,
    kind: 'Civilization',
    image: art('codex', 'cat_civs'),
    description: c.alwaysOnTrait.name + ' · ' + c.alwaysOnTrait.description,
    facts: facts({
      Leader: c.leader,
      Personality: c.personality.style,
      'Base relationship': c.personality.base,
      'Military priority': c.personality.military,
      'Expansion priority': c.personality.expansion,
      'Infrastructure priority': c.personality.infrastructure,
      ...Object.fromEntries(
        Object.entries(c.eraBonuses).map(([era, bonus]) => [title(era), bonus]),
      ),
      Cities: c.cityNames.join(', '),
    }),
    links: [group('Starting technologies', c.startingTechs.map(techKey))],
  });

export const unlocks = new Map<string, string[]>();
for (const t of TECH_LIST) {
  const keys = new Set<string>();
  for (const id of t.unlocks) {
    let key = ['units/', 'buildings/', 'resources/']
      .map((prefix) => prefix + id)
      .find((k) => entries.has(k));
    if (!key) {
      // The research data also names discoveries without a standalone gameplay definition.
      key = 'unlocks/' + id;
      const building = ['market', 'aqueduct', 'university', 'bank'].includes(id);
      add({
        key,
        category: building ? 'buildings' : 'techs',
        name: title(id),
        kind: building ? 'Building unlock' : 'Research unlock',
        image: art('techs', t.id),
        description: `Unlocked by ${t.name} in the ${eras[t.era - 1]} era.`,
        facts: [],
        links: [group('Required technology', [techKey(t.id)])],
      });
    }
    keys.add(key);
  }
  for (const [index, era] of eras.entries()) {
    add({
      key: 'buildings/city_era_' + (index + 1),
      category: 'buildings',
      name: era + ' city',
      kind: 'City architecture',
      image: '/assets/cities/frames/city_era_' + (index + 1) + '.png',
      description: 'Cities display this architecture when their owner reaches the ' + era + ' era.',
      facts: [],
      links: [],
    });
  }
  for (const b of BUILDING_LIST) if (b.unlockTech === t.id) keys.add('buildings/' + b.id);
  for (const u of UNIT_LIST) if (u.unlockTech === t.id) keys.add('units/' + u.id);
  for (const r of RESOURCE_LIST) if (r.revealTech === t.id) keys.add('resources/' + r.id);
  unlocks.set(t.id, [...keys]);
  add({
    key: techKey(t.id),
    category: 'techs',
    name: t.name,
    kind: eras[t.era - 1] + ' technology',
    image: art('techs', t.id),
    description: '',
    facts: facts({ 'Science cost': t.cost }),
    links: [
      group('Prerequisites', t.prerequisites.map(techKey)),
      group('Unlocks', [...keys]),
      group(
        'Leads to',
        TECH_LIST.filter((next) => next.prerequisites.includes(t.id)).map((next) =>
          techKey(next.id),
        ),
      ),
    ],
  });
}

// Later-era resources already name their reveal technologies in the content pack.
for (const r of RESOURCE_LIST) {
  if (!r.revealTech || entries.has(techKey(r.revealTech))) continue;
  const id = r.revealTech;
  add({
    key: techKey(id),
    category: 'techs',
    name: title(id),
    kind: 'Referenced technology',
    image: art('codex', 'cat_techs'),
    description: '',
    facts: [],
    links: [
      group(
        'Reveals',
        byId(
          'resources',
          RESOURCE_LIST.filter((resource) => resource.revealTech === id).map(
            (resource) => resource.id,
          ),
        ),
      ),
    ],
  });
}

for (const guide of mechanicsGuides) {
  for (const key of guide.related) {
    const entry = entries.get(key)!;
    if (entry.category === 'mechanics') continue;
    let guides = entry.links.find((g) => g.label === categories.mechanics);
    if (!guides) {
      guides = group(categories.mechanics, []);
      entry.links.push(guides);
    }
    guides.keys.push('mechanics/' + guide.id);
  }
}
