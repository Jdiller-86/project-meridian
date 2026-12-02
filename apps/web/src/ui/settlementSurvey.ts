import { TERRAIN_BY_ID } from '@meridian/content';
import {
  foundingSiteBlock, getTileIndex, getTileVisibility, knowsCity, rankedCitizenPlots,
  type GameState, type Tile, type Unit,
} from '@meridian/sim-core';

export function settlementSurvey(state: GameState, settler: Unit) {
  const civ = state.civs.find(c => c.id === settler.ownerCivId)!;
  const { width, height, tiles } = state.map;
  const { x, y } = settler.pos;
  const visible = (tile: Tile) => getTileVisibility(civ, tile.x, tile.y, width) === 'VISIBLE';
  const center = tiles[getTileIndex(x, y, width)]!;
  if (!visible(center)) return { blocked: false, description: 'Scout this tile to survey the city site.' };

  const known = Object.values(state.cities).filter(city => knowsCity(civ, city, width));
  const reason = foundingSiteBlock(center, civ.id, known, width);
  if (reason) {
    const description = reason === 'Too close to an existing city'
      ? 'Too close to an existing city. Settle at least three tiles away, counting diagonals.'
      : reason === 'Foreign territory'
        ? 'Foreign territory. Move the settler outside the foreign border to found a city.'
        : 'Cities need land. Move the settler off water or mountains to found a city.';
    return { blocked: true, description };
  }

  // A new city's first border reaches the eight neighboring plots. An existing
  // city's claim at this distance is stronger. Match the governor's row order for ties.
  const candidates: { tile: Tile }[] = [];
  for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tile = tiles[getTileIndex(x + dx, row, width)]!;
      if (tile !== center && visible(tile) && !tile.ownerCivId) candidates.push({ tile });
    }
  }
  const [first] = rankedCitizenPlots(candidates, civ);
  const settlement = known.some(city => city.ownerCivId === civ.id) ? 'a city' : 'your capital';
  const survey = first
    ? `Your first citizen can work ${TERRAIN_BY_ID[first.tile.terrain]!.name.toLowerCase()} for ${first.yields.food} food and ${first.yields.prod} production per turn.`
    : 'No visible neighboring plot is free for the first citizen.';
  return { blocked: false, description: `Found City establishes ${settlement} here. ${survey}` };
}
