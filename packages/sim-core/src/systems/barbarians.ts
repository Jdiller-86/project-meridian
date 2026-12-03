import { BALANCE, TERRAIN_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { chebyshevDistance, getTileIndex } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { Civilization, GameState } from '../state/types.js';
import { createUnit } from './units.js';
import { hasBit } from './visibility.js';
import { isEliminated } from './victory.js';

const RAIDERS = ['warrior', 'horseman', 'swordsman', 'musketman'] as const;

/**
 * Barbarians are not a one-off opening hazard. As in Civilization, new camps
 * rise in unclaimed land nobody is watching, and camps send out raiders, until
 * the world has settled into its industrial age. Raiders match the leading era.
 */
export function stirBarbarians(state: GameState, barbarians: Civilization): SimEvent[] {
  const rules = BALANCE.barbarians;
  const nations = state.civs.filter(c => c.templateId !== 'barbarians' && !isEliminated(state, c));
  if (!nations.length || state.turn < rules.spawnFromTurn) return [];
  const era = Math.max(...nations.map(c => c.era));
  if (era > rules.lastSpawnEra) return [];
  const { width, tiles } = state.map;
  const raider = RAIDERS[Math.min(RAIDERS.length - 1, era - 1)]!;
  const events: SimEvent[] = [];
  const occupied = new Set(Object.values(state.units).map(u => getTileIndex(u.pos.x, u.pos.y, width)));
  const spawn = (x: number, y: number) => {
    const id = 'unit_barbarians_' + ++state.nextEntitySeq;
    state.units[id] = createUnit(id, barbarians, raider, { x, y });
    occupied.add(getTileIndex(x, y, width));
  };

  const camps = tiles.filter(t => t.hasBarbarianCamp);
  if (state.turn % rules.spawnInterval === 0 && camps.length < Math.ceil(nations.length / rules.campsPerCivs)) {
    const cities = Object.values(state.cities);
    const sites = tiles.filter((t, i) => {
      const terrain = TERRAIN_BY_ID[t.terrain]!;
      return terrain.domain === 'land' && terrain.passable && t.terrain !== 'mountain' && !t.ownerCivId &&
        !t.hasRuins && !t.hasVillage && !t.hasBarbarianCamp && !occupied.has(i) &&
        nations.every(c => !hasBit(c.visibleBitset, i)) &&
        cities.every(c => chebyshevDistance(c.pos, t, width) >= rules.minimumCityDistance);
    });
    if (sites.length) {
      const site = sites[Math.floor(nextRandom(state) * sites.length)]!;
      state.map.tiles = tiles.map(t => t === site ? { ...t, hasBarbarianCamp: true, campSpawnTurn: state.turn } : t);
      spawn(site.x, site.y);
      events.push({ type: 'BARBARIANS_APPEARED', pos: { x: site.x, y: site.y } });
    }
  }

  if (state.turn % rules.raiderInterval === 0) {
    const raiders = Object.values(state.units).filter(u => u.ownerCivId === barbarians.id);
    for (const camp of state.map.tiles.filter(t => t.hasBarbarianCamp)) {
      const nearby = raiders.filter(u => chebyshevDistance(u.pos, camp, width) <= 3).length;
      if (nearby >= rules.raidersPerCamp) continue;
      const index = getTileIndex(camp.x, camp.y, width);
      if (occupied.has(index) && !raiders.some(u => u.pos.x === camp.x && u.pos.y === camp.y)) continue;
      spawn(camp.x, camp.y);
    }
  }
  return events;
}
