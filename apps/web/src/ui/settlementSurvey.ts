import { BALANCE, RESOURCES_BY_ID, TERRAIN_BY_ID, UNIT_LIST } from '@meridian/content';
import {
  chebyshevDistance, foundingSiteBlock, getTileIndex, getTileVisibility, knowsCity, rankedCitizenPlots,
  type GameState, type SiteSurvey, type Tile, type Unit,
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

/** Up to three suggested sites, best first, at least three tiles apart so each pin offers a different choice. */
export function suggestedSites(sites: SiteSurvey[], width: number, limit = 3): SiteSurvey[] {
  const picks: SiteSurvey[] = [];
  for (const site of sites) {
    if (picks.length >= limit) break;
    // A site that cannot feed its first citizens is never suggested.
    if (site.feeding < 2 || site.score <= 0) continue;
    if (picks.every(p => chebyshevDistance(p.pos, site.pos, width) >= 3)) picks.push(site);
  }
  return picks;
}

const names = (ids: string[]) => [...new Set(ids)].map(id => RESOURCES_BY_ID[id]!.name);
const plural = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

/** What a strategic or luxury resource does for the civilization, in a few words. */
export function resourceUse(id: string): string {
  const resource = RESOURCES_BY_ID[id]!;
  if (resource.category === 'luxury') return '+1 happiness cap in every city';
  if (resource.category === 'strategic') {
    const units = UNIT_LIST.filter(u => u.requiredResources?.includes(id)).map(u => u.name);
    return units.length ? 'needed for ' + units.join(', ') : 'a strategic resource';
  }
  return Object.entries(resource.bonusYields).map(([k, v]) => '+' + v + ' ' + ({food:'food', prod:'production', trade:'trade'} as Record<string, string>)[k]).join(', ') + ' when worked';
}

/** The plain reasons behind a suggested city site, for the map's hover line. */
export function siteReasons(site: SiteSurvey, rank: number): string {
  const parts = ['Suggested city site ' + rank];
  const feeding = Math.floor(site.feeding);
  parts.push(feeding >= BALANCE.settlement.feedingPlots ? plural(feeding, 'plot') + ' that feed a citizen' : 'only ' + plural(feeding, 'plot') + ' that feed a citizen');
  if (site.river) parts.push('river');
  if (site.coast) parts.push('coast for a harbor and ships');
  for (const id of site.newResources) parts.push('first ' + RESOURCES_BY_ID[id]!.name + ' (' + resourceUse(id) + ')');
  const known = names([...site.luxuries, ...site.strategics].filter(id => !site.newResources.includes(id)));
  const bonuses = names(site.bonuses);
  if (known.length || bonuses.length) parts.push([...known, ...bonuses].join(', '));
  if (site.shared) parts.push('shares ' + plural(site.shared, 'plot') + ' with nearby cities');
  if (site.unexplored) parts.push(plural(site.unexplored, 'plot') + ' unexplored');
  if (site.danger) parts.push('hostile units or a camp nearby');
  parts.push(site.distance ? plural(site.distance, 'tile') + ' away' : 'settle here');
  return parts.join(' · ');
}
