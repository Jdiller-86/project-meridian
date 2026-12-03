import { BALANCE, CIVS_BY_ID, DISCOVERIES } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { chebyshevDistance, getTileIndex } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { GameState, Tile, Unit } from '../state/types.js';
import { nextCityName } from './cityNames.js';
import { rebuildBorders } from './borders.js';
import { closeHostileRoutes } from './caravans.js';
import { getAvailableTechs, researchCost } from './economy.js';
import { recomputeVisibility } from './visibility.js';

type Discovery = Extract<SimEvent, { type: 'SITE_DISCOVERED' }>;

/** HP a unit can lose before it becomes too weak to hold a conquered camp. */
export function campOccupationHealthMargin(unit: Unit): number {
  return unit.hp - Math.floor(unit.maxHp * BALANCE.combat.campOccupationHealthShare);
}

export function visitSite(state: GameState, unit: Unit, tile: Tile): SimEvent[] {
  const civId = unit.ownerCivId;
  const site = tile.hasBarbarianCamp ? 'camp' : tile.hasVillage ? 'village' : tile.hasRuins ? 'ruins' : undefined;
  if (!site) return [];
  const civ = state.civs.find(c => c.id === civId)!;
  if (civ.templateId === 'barbarians') return [];

  const { x, y } = tile;
  const index = getTileIndex(x, y, state.map.width);
  state.map.tiles[index] = { ...tile, hasRuins: false, hasVillage: false, hasBarbarianCamp: false };
  const available = site === 'camp' ? [] : getAvailableTechs(state, civId);
  const targets = available.filter(t => !civ.researchBoosts?.[t.id] &&
    (t.id !== civ.activeTechId || civ.techProgress < researchCost(civ, t, state)));
  const pool = DISCOVERIES[site].filter(r => r.kind === 'gold' || (r.kind === 'insight' ? targets.length : available.length));
  const gift = pool.length === 1 ? pool[0]! : pool[Math.floor(nextRandom(state) * pool.length)]!;
  let reward: Discovery['reward'];
  if (gift.kind === 'insight') {
    const tech = targets[Math.floor(nextRandom(state) * targets.length)]!;
    const amount = Math.max(1, Math.floor(researchCost(civ, tech, state) * gift.percent / 100));
    civ.researchBoosts = { ...civ.researchBoosts, [tech.id]: amount };
    reward = { kind: 'insight', techId: tech.id, amount };
  } else {
    if (gift.kind === 'gold') civ.gold += gift.amount;
    else civ.techProgress += gift.amount;
    reward = { kind: gift.kind, amount: gift.amount };
  }
  const events: SimEvent[] = [{ type: 'SITE_DISCOVERED', site, reward, civId, pos: { x, y } }];

  const nation = CIVS_BY_ID[civ.templateId]!;
  if (
    site === 'camp' &&
    nation.effects.convertCamps && campOccupationHealthMargin(unit) > 0 &&
    Object.values(state.cities).every((c) => chebyshevDistance(c.pos, { x, y }, state.map.width) > 2)
  ) {
    const id = 'city_' + civ.templateId + '_' + ++state.nextEntitySeq;
    const name = nextCityName(state, nation.cityNames, 'Camp', state.nextEntitySeq);
    state.cities[id] = {
      id, name, pos: { x, y }, ownerCivId: civId, isCapital: false, population: 1,
      foodProgress: 0, productionQueue: [], productionProgress: 0, buildings: [],
      cultureTotal: 0, borderLevel: 1, loyalty: 100, focus: 'balanced', lockedTiles: [],
      seenBy: [civId],
    };
    // Moving and disembarking normally share untouched tiles with the previous snapshot.
    state.map.tiles = state.map.tiles.map(t => ({ ...t }));
    rebuildBorders(state);
    events.push(...closeHostileRoutes(state));
    for (const owner of state.civs) recomputeVisibility(state, owner.id);
    events.push({ type: 'CITY_FOUNDED', cityId: id, pos: { x, y }, name }, { type: 'BORDERS_CHANGED' });
  }
  return events;
}
