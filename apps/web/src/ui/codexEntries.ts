import { programReward, projectArt } from './cityPrograms.js';
import { unitPortrait } from './unitArt.js';
import { mechanicsGuides } from './mechanicsGuides.js';
import { perkSummary } from './perks.js';
import { resourceNeed, resourceTrade, resourceUse } from './resourceGuide.js';
import {
  type CivDef,
  BALANCE,
  BUILDING_LIST,
  CIV_LIST,
  TECHS_BY_ID,
  DISCOVERIES,
  EARTHWORKS_TECH,
  TERRAIN_BY_ID,
  SITE_DEFENSES,
  GOVERNMENTS,
  IMPROVEMENTS,
  RESOURCE_LIST,
  TECH_LIST,
  TERRAIN_LIST,
  UNITS_BY_ID,
} from '@meridian/content';

export const eras = ['Ancient', 'Medieval', 'Industrial', 'Modern'] as const;
export function eraBonus(nation: CivDef, era: typeof eras[number]) {
  return nation.eraBonuses[era.toLowerCase() as keyof CivDef['eraBonuses']];
}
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
const formerGovernmentPages = new Map(GOVERNMENTS.filter(g => g.id === g.civic)
  .map(g => ['unlocks/' + g.id, techKey(g.civic)]));
export const articleKey = (key: string) => formerGovernmentPages.get(key) ?? key;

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

for (const [id, name, image, description] of [
  ['village', 'Village', '/assets/events/village.webp', 'Enter a friendly village to receive a gift from its people.'],
  ['ruins', 'Ancient ruins', '/assets/landmarks/frames/ancient_ruins.png', 'Enter the ruins to recover a cache or learn from surviving records.'],
  ['camp', 'Barbarian camp', '/assets/landmarks/frames/barbarian_camp.png', `Barbarian warriors patrol near their camp and attack nearby units. Even when they leave, guards with ${SITE_DEFENSES.camp.strength} defense and ${SITE_DEFENSES.camp.hp} HP hold the camp. Occupy it with a land unit to collect the gold bounty. A camp can offer one bonus. Mongolia has a ${Math.round(BALANCE.barbarians.mongolSettlementChance * 100)}% chance to gain a city. Other civilizations have a ${Math.round(BALANCE.barbarians.campSettlementChance * 100)}% chance until their first camp joins them. A new city must be at least three tiles from every existing city. Instead of a settlement, a camp has a ${Math.round(BALANCE.barbarians.campResearchChance * 100)}% chance to grant science. If there is no room for a settlement or research is complete, the corresponding bonus is lost. New camps appear in unwatched wilderness until the Modern era, and their raiders sack towns without holding them.`],
] as const) {
  add({ key: 'sites/' + id, name, image, description, category: 'terrain', kind: 'Exploration site',
    facts: [['Possible rewards', DISCOVERIES[id].map(r => r.kind === 'insight' ? r.percent + '% off one available discovery' : r.amount + ' ' + r.kind).concat(id === 'camp' ? ['New city'] : []).join(' · ')],
      ['Claimed by', id === 'camp' ? 'The occupying civilization collects gold and may gain a bonus.' : 'The first civilization to enter. Each site gives one reward.']],
    links: [group('Field guide', id === 'camp' ? ['mechanics/combat', 'mechanics/movement'] : ['mechanics/movement', 'mechanics/research'])],
  });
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

const units = Object.values(UNITS_BY_ID);
for (const u of units) {
  const next = u.upgradesTo ? UNITS_BY_ID[u.upgradesTo] : undefined;
  const route = [u.name];
  let step = next;
  while (step) {
    route.push(step.name);
    step = step.upgradesTo ? UNITS_BY_ID[step.upgradesTo] : undefined;
  }
  add({
    key: 'units/' + u.id,
    category: 'units',
    name: u.name,
    kind: eras[u.era - 1] + (u.refitOf ? ' field refit' : ' unit'),
    image: unitPortrait(u.id),
    description: u.role,
    sections: [['In the field', u.special], ['Upgrade path', u.refitOf ? 'This is the final field refit.' : route.join(' → ')]],
    facts: facts({
      Attack: u.attack,
      'Bow range': u.rangedShot && u.rangedShot.range + ' tiles',
      'Damage on hit': u.rangedShot && u.rangedShot.damage + ' HP',
      Defense: u.defense,
      Movement: u.move,
      'Mountain travel': u.crossesMountains ? 'Climbing ends movement for the turn' : undefined,
      Production: u.refitOf ? undefined : u.cost,
      'Next upgrade': next?.unlockTech ? TECHS_BY_ID[next.unlockTech]!.name + ' · ' + (next.cost - u.cost) + ' gold' : undefined,
      'Extra sight': u.sightBonus ? '+' + u.sightBonus : undefined,
      Domain: title(u.domain),
      Withdrawal: u.mounted ? 'At 1 HP against a non-mounted defender with at least 2 HP' : undefined,
      'Attacks per turn': u.attacksPerTurn,
      'Ignores walls': u.ignoresWalls ? 'Yes' : undefined,
      'Coastal support': u.coastalSupport ? '+' + u.coastalSupport * 100 + '%' : undefined,
      [u.againstWallsOnly ? 'Attack against walled cities' : 'City attack bonus']: u.cityAttackBonus ? '+' + u.cityAttackBonus * 100 + '%' : undefined,
      'Cargo capacity': u.cargoCapacity,
      'Can found cities': u.canFoundCity ? 'Yes' : undefined,
    }),
    links: [
      group('Required technology', u.unlockTech ? [techKey(u.unlockTech)] : []),
      group('Required resources', byId('resources', u.requiredResources)),
      group('Upgrades to', u.upgradesTo ? ['units/' + u.upgradesTo] : []),
      group('Upgrades from', units.filter(source => source.upgradesTo === u.id).map(source => 'units/' + source.id)),
    ],
  });
}
for (const [index, era] of eras.entries()) {
  add({
    key: 'buildings/city_era_' + (index + 1),
    category: 'buildings',
    name: era + ' city',
    kind: 'City architecture',
    image: '/assets/cities/frames/city_era_' + (index + 1) + '.png',
    description: 'Cities display this architecture in the ' + era + ' era. A new settlement gains a fuller skyline at three population. Capitals use the larger layout from the start.',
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
    image: projectArt(b.id),
    description: b.description,
    facts: facts({
      [b.id === 'world_bank' ? 'Construction turns' : 'Production']: b.cost,
      ...(b.program ? { 'On completion': programReward(b.id), 'Rest after each performance': b.program.cooldownTurns + ' turns' } : { 'Gold upkeep': b.maintenance }),
    }),
    links: [group('Required technology', b.unlockTech ? [techKey(b.unlockTech)] : []),
      ...(b.program ? [group('Required building', ['buildings/' + b.program.venue])] : [])],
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
      Domain: t.id === 'mountain' ? 'High ground' : title(t.domain),
      'Movement cost': t.id === 'mountain' ? 'Climbing ends movement for the turn' : t.passable ? (t.moveCost ?? '—') : 'Impassable',
      'Defense bonus': 100 * t.defenseBonus + '%',
      'Mounted or tank attack into this terrain': t.mountedAttackBonus ? Math.round(100 * t.mountedAttackBonus) + '%' : undefined,
    }),
    links: [
      ...(t.id === 'mountain' ? [group('Can climb', units.filter(u => u.crossesMountains).map(u => 'units/' + u.id))] : []),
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
  const improvement = IMPROVEMENTS.find(i => i.resources.includes(r.id));
  const benefit = Object.entries(r.bonusYields).map(([yieldId, n]) =>
    '+' + n + ' ' + (yieldId === 'prod' ? 'production' : yieldId)).join(' and ');
  add({
    key: 'resources/' + r.id,
    category: 'terrain',
    name: r.name,
    kind: title(r.category) + ' resource',
    image: '/assets/landmarks/frames/' + (r.id === 'iron' ? 'iron_mine' : r.id) + '.png',
    description: 'A worked tile containing ' + r.name + ' provides ' + benefit + '. ' +
      (r.category === 'luxury' ? 'Connect a domestic supply or import one to raise the happiness cap in every city by one. Extra copies can be traded.' :
        r.category === 'strategic' ? 'A domestic supply connection or a trade agreement supplies this resource for the units listed below.' :
        'Its benefit goes to the city working the tile.') +
      (r.category !== 'bonus' && improvement ? ' Build a ' + improvement.name + ' on a connected deposit to supply ' +
        (1 + improvement.extraResourceCopies) + ' copies, even while the plot is unworked.' : ''),
    facts: facts({
      'Bonus food': r.bonusYields.food ?? 0,
      'Bonus production': r.bonusYields.prod ?? 0,
      'Bonus trade': r.bonusYields.trade ?? 0,
      Happiness: r.happiness ?? 0,
    }),
    sections: [
      ['What it does', resourceUse(r.id).replace(/^./, c => c.toUpperCase()) + '.'],
      ['How many you need', resourceNeed(r.id)],
      ...(r.category === 'bonus' ? [] : [['Trading', resourceTrade(r.id)] as [string, string]]),
    ],
    links: [
      group('Revealed by', r.revealTech ? [techKey(r.revealTech)] : []),
      group(
        'Required by',
        byId(
          'units',
          units.filter((u) => u.requiredResources.includes(r.id)).map((u) => u.id),
        ),
      ),
      group('Found on', byId('terrain', r.validTerrains)),
    ],
  });
}
export const wonderKey = (name: string) => 'wonders/' + name;
for (const c of CIV_LIST) {
  const wonders = c.effects.startingWonders ?? [];
  for (const name of wonders) {
    add({
      key: wonderKey(name), category: 'buildings', name, kind: 'Ancient wonder',
      image: '/assets/city-ledger/projects/' + name.toLowerCase().replaceAll(' ', '-') + '.webp',
      description: 'One of the wonders that can be founded with the first capital of ' + c.name + '. It adds 1 culture per turn to that city.',
      facts: [], links: [group('Civilization', ['civs/' + c.id])],
    });
  }
  add({
    key: 'civs/' + c.id,
    category: 'civs',
    name: c.name,
    kind: 'Civilization',
    image: '/assets/diplomacy/' + c.id + '.webp',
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
    links: [group('Starting technologies', c.startingTechs.map(techKey)), group('Starting wonders', wonders.map(wonderKey))],
  });
}

export const unlocks = new Map<string, string[]>();
/** A government's illustration, or its civic's while the government has none of its own. */
export const governmentArt = (g: { id: string; art?: string }) => g.art ? '/assets/' + g.art : art('techs', GOVERNMENTS.find(x => x.id === g.id)!.civic);
export const governmentBenefit = (g: Pick<typeof GOVERNMENTS[number], 'amount' | 'yieldType' | 'penaltyType' | 'penalty'>) =>
  '+' + g.amount + ' ' + g.yieldType + ', −' + g.penalty + ' ' + g.penaltyType + ' per city each turn';
for (const g of GOVERNMENTS) {
  const use = g.yieldType === 'gold' ? 'Use the extra income to cover building upkeep, pay for trade or rush production.' :
    g.yieldType === 'science' ? 'Choose it when you want your next discovery sooner.' : g.yieldType === 'culture' ? 'Choose it to grow your borders and earn Great People sooner.' :
    'Choose it when several cities are training units or constructing buildings.';
  add({ key: articleKey('unlocks/' + g.id), name: g.name, category: 'techs', kind: 'Form of government',
    image: governmentArt(g),
    description: 'Adopting ' + g.name + ' gives each of your cities ' + g.amount + ' extra ' + g.yieldType + ' per turn and costs ' + g.penalty + ' ' + g.penaltyType + ' per city. ' + use +
      (g.perk ? ' ' + perkSummary(g.perk, g.yieldType) : ''),
    sections: [['How to adopt it', 'Research ' + TECHS_BY_ID[g.civic]!.name + ' to unlock this government. Choose Adopt when the choices appear, or decide later through Government in the Technology Tree. Switching replaces both the benefit and the cost.']],
    facts: facts({ 'While adopted': governmentBenefit(g) }), links: [group('Required research', [techKey(g.civic)])],
  });
}
for (const [id, name, tech] of [['engineering','River road trade','engineering'], ['rail_network','Rail network','railroads']] as const) {
  const discovery = TECH_LIST.find(t => t.id === tech)!;
  add({ key: 'unlocks/' + id, name, kind: 'Infrastructure', category: 'techs', image: art('techs', discovery.id),
    description: discovery.description, facts: [], links: [group('Required technology', [techKey(discovery.id)]), group('Field guide', ['mechanics/roads'])] });
}
add({ key: 'unlocks/earthworks', name: 'Earthworks', kind: 'Infrastructure', category: 'techs',
  image: art('techs', EARTHWORKS_TECH.id),
  description: 'Open Improvements in a city and choose Survey earthworks. Select an owned plot to preview its yields and fund one permanent change. Grading removes its improvement and preserves its roads, rivers and resource deposit.',
  facts: EARTHWORKS_TECH.earthworks!.map(work => [TERRAIN_BY_ID[work.from]!.name + ' → ' + TERRAIN_BY_ID[work.to]!.name, work.gold + ' gold']),
  links: [group('Required technology', [techKey(EARTHWORKS_TECH.id)]), group('Terrain', ['terrain/mountain', 'terrain/hills', 'terrain/plains'])] });
add({ key: 'unlocks/ocean_voyages', name: 'Deep ocean travel', kind: 'Movement', category: 'techs',
  image: unitPortrait('galley'), description: 'Celestial Navigation lets existing Galleys cross deep ocean. Build a Galley after Alphabet, research Writing and Celestial Navigation, then use Move to cross deep water. To take troops or settlers, bring them alongside and open Cargo to load them before sailing.',
  facts: [], links: [group('Required technology', [techKey('celestial_navigation')]),group('Transport', ['units/galley','mechanics/transport'])] });
add({ key: 'unlocks/coastal_embarkation', name: 'Coastal embarkation', kind: 'Movement', category: 'techs',
  image: art('techs', 'navigation'), description: 'Move any land unit onto a Coast tile to launch a small boat. Embarking and landing use the rest of the turn. Embarked units can defend themselves. Load them aboard a Galley, Caravel or Troopship to cross Ocean.',
  facts: [], links: [group('Field guide', ['mechanics/transport']), group('Required technology', [techKey('navigation')])] });
for (const t of TECH_LIST) {
  const civicKey = techKey(t.id);
  const government = entries.get(civicKey);
  const keys = new Set<string>();
  for (const id of t.unlocks) {
    const key = ['units/', 'buildings/', 'resources/', 'unlocks/']
      .map((prefix) => articleKey(prefix + id))
      .find((k) => entries.has(k));
    if (!key) throw new Error('Missing Codex article for ' + t.name + ' unlock ' + id);
    keys.add(key);
  }
  for (const b of BUILDING_LIST) if (b.unlockTech === t.id) keys.add('buildings/' + b.id);
  for (const u of units) if (u.unlockTech === t.id) keys.add('units/' + u.id);
  for (const r of RESOURCE_LIST) if (r.revealTech === t.id) keys.add('resources/' + r.id);
  unlocks.set(t.id, [...keys]);
  add({
    key: civicKey,
    category: 'techs',
    name: t.name,
    kind: eras[t.era - 1] + ' ' + t.kind + (government ? ' and government' : ''),
    image: government?.image ?? art('techs', t.id),
    description: t.description,
    sections: [['When to research', t.purpose], ...(t.insight ? [['Research insight', t.insight.hint + ' to save ' + t.insight.percent + '% of the current science cost.'] as [string, string]] : []), ...(government ? [['Government benefit', government.description] as [string, string], ...(government.sections ?? [])] : [])],
    facts: facts({ 'Base science cost': t.cost }),
    links: [
      group('Prerequisites', t.prerequisites.map(techKey)),
      group('Unlocks', [...keys].filter(key => key !== civicKey)),
      group(
        'Leads to',
        TECH_LIST.filter((next) => next.prerequisites.includes(t.id)).map((next) =>
          techKey(next.id),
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
