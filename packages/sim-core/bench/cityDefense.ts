import { UNITS_BY_ID } from '@meridian/content';
import { computeEffectiveStrength, getTileIndex, type City, type GameState } from '../src/index.js';

export function garrisonStrength(state: GameState, city: City): number {
  const tile = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
  return Object.values(state.units).reduce((sum, unit) => {
    if (unit.ownerCivId !== city.ownerCivId || unit.transportId || UNITS_BY_ID[unit.typeId]!.attack <= 0 ||
        unit.pos.x !== city.pos.x || unit.pos.y !== city.pos.y) return sum;
    return sum + computeEffectiveStrength(state, unit, false, tile).strength * unit.hp / unit.maxHp;
  }, 0);
}
