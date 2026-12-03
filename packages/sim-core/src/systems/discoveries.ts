import { BALANCE, CIVS_BY_ID, DISCOVERIES } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { chebyshevDistance, getTileIndex } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { CivId, Civilization, GameState, Tile } from '../state/types.js';
import { nextCityName } from './cityNames.js';
import { rebuildBorders } from './borders.js';
import { closeHostileRoutes } from './caravans.js';
import { getAvailableTechs, researchCost } from './economy.js';
import { recomputeVisibility } from './visibility.js';

type Discovery = Extract<SimEvent, { type: 'SITE_DISCOVERED' }>;

export function campSettlementChance(civ: Civilization): number {
  const nation = CIVS_BY_ID[civ.templateId];
  if (!nation || civ.templateId === 'barbarians') return 0;
  if (nation.effects.convertCamps) return BALANCE.barbarians.mongolSettlementChance;
  return civ.campSettlementUsed ? 0 : BALANCE.barbarians.campSettlementChance;
}

function clearCamp(state: GameState, civ: Civilization, tile: Tile, index: number): SimEvent[] {
  // A separate stream fixes each camp's spoils at birth, regardless of later battles or visit order.
  const rngState = state.seed ^ 0x43414d50 ^ Math.imul(index, 0x9e3779b1) ^ Math.imul(tile.campSpawnTurn ?? 0, 0x85ebca6b);
  const roll = nextRandom({ rngState });
  const pos = { x: tile.x, y: tile.y };
  const bounty = DISCOVERIES.camp.find(r => r.kind === 'gold')!;
  civ.gold += bounty.amount;
  const researchChance = BALANCE.barbarians.campResearchChance;
  if (roll >= researchChance && roll < researchChance + campSettlementChance(civ) &&
    Object.values(state.cities).every(city => chebyshevDistance(city.pos, pos, state.map.width) > 2)) {
    const nation = CIVS_BY_ID[civ.templateId]!;
    const id = 'city_' + civ.templateId + '_' + ++state.nextEntitySeq;
    const name = nextCityName(state, nation.cityNames, 'Camp', state.nextEntitySeq);
    state.cities[id] = {
      id, name, pos, ownerCivId: civ.id, isCapital: false, population: 1,
      foodProgress: 0, productionQueue: [], productionProgress: 0, buildings: [],
      cultureTotal: 0, borderLevel: 1, loyalty: 100, focus: 'balanced', lockedTiles: [], seenBy: [civ.id],
    };
    if (!nation.effects.convertCamps) civ.campSettlementUsed = true;
    // Moving and disembarking normally share untouched tiles with the previous snapshot.
    state.map.tiles = state.map.tiles.map(t => ({ ...t }));
    rebuildBorders(state);
    const closedRoutes = closeHostileRoutes(state);
    for (const owner of state.civs) recomputeVisibility(state, owner.id);
    return [
      { type: 'SITE_DISCOVERED', site: 'camp', civId: civ.id, pos, goldBounty: bounty.amount,
        reward: { kind: 'settlement', cityId: id, name } },
      ...closedRoutes, { type: 'CITY_FOUNDED', cityId: id, pos, name }, { type: 'BORDERS_CHANGED' },
    ];
  }
  const research = roll < researchChance && getAvailableTechs(state, civ.id).length > 0;
  if (research) {
    const gift = DISCOVERIES.camp.find(r => r.kind === 'science')!;
    civ.techProgress += gift.amount;
    return [{ type: 'SITE_DISCOVERED', site: 'camp', civId: civ.id, pos, goldBounty: bounty.amount, reward: { ...gift } }];
  }
  return [{ type: 'SITE_DISCOVERED', site: 'camp', civId: civ.id, pos, reward: { ...bounty } }];
}

export function visitSite(state: GameState, civId: CivId, tile: Tile): SimEvent[] {
  const site = tile.hasBarbarianCamp ? 'camp' : tile.hasVillage ? 'village' : tile.hasRuins ? 'ruins' : undefined;
  if (!site) return [];
  const civ = state.civs.find(c => c.id === civId)!;
  if (civ.templateId === 'barbarians') return [];

  const { x, y } = tile;
  const index = getTileIndex(x, y, state.map.width);
  state.map.tiles[index] = { ...tile, hasRuins: false, hasVillage: false, hasBarbarianCamp: false };
  if (site === 'camp') {
    delete state.map.tiles[index].campSpawnTurn;
    return clearCamp(state, civ, tile, index);
  }
  const available = getAvailableTechs(state, civId);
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
  return [{ type: 'SITE_DISCOVERED', site, reward, civId, pos: { x, y } }];
}
