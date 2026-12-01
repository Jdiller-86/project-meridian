import { TERRAIN_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { getTileIndex, wrapX } from '../grid/iso.js';
import type { GameState, Unit } from '../state/types.js';
import { atWar } from '../systems/diplomacy.js';
import { hasBit } from '../systems/visibility.js';

/**
 * Per-turn enemy danger map for a civilization.
 * Each cell holds the sum of visible wartime enemy attack potential that can
 * reach that tile on the next turn.
 */
export function buildThreatMap(state: GameState, civId: string): Int16Array {
  const { width, height, tiles } = state.map;
  const threat = new Int16Array(width * height);
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return threat;

  for (const unit of Object.values(state.units)) {
    if (unit.transportId || unit.ownerCivId === civId) continue;
    if (!atWar(state, civId, unit.ownerCivId)) continue;
    const uIdx = getTileIndex(unit.pos.x, unit.pos.y, width);
    if (!hasBit(civ.visibleBitset, uIdx)) continue;
    const def = UNITS_BY_ID[unit.typeId];
    if (!def || def.attack <= 0) continue;

    const power = Math.max(
      1,
      Math.round(def.attack * (unit.isArmy ? 2.5 : 1) * (unit.hp / Math.max(1, unit.maxHp))),
    );
    const reach = def.rangedShot
      ? def.rangedShot.range
      : def.domain === 'air'
        ? Math.min(4, def.move)
        : Math.min(3, def.move);
    const minY = Math.max(0, unit.pos.y - reach);
    const maxY = Math.min(height - 1, unit.pos.y + reach);
    for (let y = minY; y <= maxY; y++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = wrapX(unit.pos.x + dx, width);
        const idx = getTileIndex(x, y, width);
        if (!def.rangedShot && def.domain !== 'air') {
          const terrain = TERRAIN_BY_ID[tiles[idx]!.terrain];
          if (def.domain === 'naval' && terrain?.domain !== 'naval') continue;
          if (def.domain === 'land' && terrain?.domain === 'naval' && !terrain.embarkTech) continue;
        }
        threat[idx] = threat[idx]! + power;
      }
    }
  }

  for (const city of Object.values(state.cities)) {
    if (city.ownerCivId === civId || !atWar(state, civId, city.ownerCivId)) continue;
    const cIdx = getTileIndex(city.pos.x, city.pos.y, width);
    if (!hasBit(civ.visibleBitset, cIdx)) continue;
    const minY = Math.max(0, city.pos.y - 1);
    const maxY = Math.min(height - 1, city.pos.y + 1);
    for (let y = minY; y <= maxY; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = wrapX(city.pos.x + dx, width);
        const idx = getTileIndex(x, y, width);
        threat[idx] = threat[idx]! + 3;
      }
    }
  }

  return threat;
}

/**
 * Strict tactical execution order so bombardment softens defenses before melee
 * commits and civilians move after threats are cleared.
 */
export function tacticalActionOrder(unit: Unit): number {
  const def = UNITS_BY_ID[unit.typeId];
  if (!def) return 5;
  if (def.domain === 'air') return 0;
  if (def.rangedShot || (def.cityAttackBonus ?? 0) > 0) return 1;
  if (def.domain === 'naval' && def.attack > 0 && (def.cargoCapacity ?? 0) === 0) return 2;
  if (def.domain === 'land' && def.attack > 0) return 3;
  if ((def.cargoCapacity ?? 0) > 0) return 4;
  return 5;
}
