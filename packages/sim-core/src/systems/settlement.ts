import { BALANCE, CIVS_BY_ID, RESOURCES_BY_ID, TERRAIN_BY_ID } from '@meridian/content';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, Civilization, GameState, GridCoord } from '../state/types.js';
import { atWar } from './diplomacy.js';
import { tileYields } from './economy.js';
import { hasBit, knowsCity } from './visibility.js';

/** Why a city site scored as it did, in terms a player can read. Everything comes from what the civilization has explored. */
export interface SiteSurvey {
  pos: GridCoord;
  score: number;
  /** Tiles from the settler, counting diagonals. */
  distance: number;
  /** Plots of 2+ food the city can work (shared or outer plots count less). */
  feeding: number;
  /** Resource ids in the city radius, by kind. Luxuries and strategics the civilization has not connected yet are listed in `newResources`. */
  bonuses: string[];
  luxuries: string[];
  strategics: string[];
  newResources: string[];
  river: boolean;
  coast: boolean;
  /** Plots another known city already reaches. */
  shared: number;
  /** Plots of the radius not yet explored. */
  unexplored: number;
  /** A hostile unit or barbarian camp is near. */
  danger: boolean;
}

const distance = (s: GameState, a: GridCoord, b: GridCoord) => chebyshevDistance(a, b, s.map.width);

/** Explored open land at least three tiles from every known city, free of a seen camp or foreign border. */
export function knownSettlementLand(s: GameState, civ: Civilization, p: GridCoord, knownCities: City[]) {
  const index = getTileIndex(p.x, p.y, s.map.width);
  if (!hasBit(civ.exploredBitset, index)) return false;
  const tile = s.map.tiles[index]!;
  return TERRAIN_BY_ID[tile.terrain]?.domain === 'land' &&
    (!hasBit(civ.visibleBitset, index) || (!tile.hasBarbarianCamp && (!tile.ownerCivId || tile.ownerCivId === civ.id))) &&
    knownCities.every(c => distance(s, c.pos, p) > 2);
}

/**
 * Search outward from `origin` for city sites a civilization knows about, best first, and the first
 * unexplored edge worth scouting if none is good enough. Fog-honest: it reads only explored tiles,
 * cities the civilization knows and units it can see. Ties keep the site found first.
 */
export function surveySettleSites(s: GameState, origin: GridCoord, civId: string): { sites: SiteSurvey[]; frontier?: GridCoord } {
  const civ = s.civs.find(c => c.id === civId)!;
  const techs = civ.unlockedTechs;
  const maritime = CIVS_BY_ID[civ.templateId]?.personality.style === 'Maritime';
  const cities = Object.values(s.cities).filter(c => knowsCity(civ, c, s.map.width));
  const foreign = Object.values(s.units).filter(u => !u.transportId && u.ownerCivId !== civId &&
    hasBit(civ.visibleBitset, getTileIndex(u.pos.x, u.pos.y, s.map.width)));
  const blocked = new Set([...foreign, ...cities.filter(c => c.ownerCivId !== civId)]
    .map(occupant => getTileIndex(occupant.pos.x, occupant.pos.y, s.map.width)));
  const hostiles = foreign.filter(u => u.ownerCivId === 'civ_barbarians' || atWar(s, civId, u.ownerCivId));
  const { foodWeight, outerRingPercent, feedingPlots, shortfallPenalty, riverBonus, newResourceBonus, searchSites } = BALANCE.settlement;

  const sites: SiteSurvey[] = [];
  const seen = new Set([getTileIndex(origin.x, origin.y, s.map.width)]), queue = [origin];
  let frontier: GridCoord | undefined;
  for (let head = 0; head < queue.length && sites.length < searchSites; head++) {
    const p = queue[head]!;
    if (knownSettlementLand(s, civ, p, cities) && !hostiles.some(h => distance(s, h.pos, p) <= 1)) {
      const site: SiteSurvey = { pos: p, score: -distance(s, origin, p) * 0.5, distance: distance(s, origin, p), feeding: 0,
        bonuses: [], luxuries: [], strategics: [], newResources: [], river: !!s.map.tiles[getTileIndex(p.x, p.y, s.map.width)]!.hasRiver,
        coast: false, shared: 0, unexplored: 0, danger: false };
      if (hostiles.some(h => distance(s, h.pos, p) <= 2)) { site.score -= 20; site.danger = true; }
      // A city grows only on food: each citizen eats two. Score the two-tile radius it will work,
      // weighting food, and mark down a site with too few plots that feed a citizen on their own.
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const y = p.y + dy;
        if (y < 0 || y >= s.map.height) continue;
        const index = getTileIndex(wrapX(p.x + dx, s.map.width), y, s.map.width);
        const ring = Math.max(Math.abs(dx), Math.abs(dy)) === 2 ? outerRingPercent / 100 : 1;
        const plot = { x: wrapX(p.x + dx, s.map.width), y };
        // Land another city already holds feeds nobody new; land a neighbor will also reach is shared.
        if (hasBit(civ.exploredBitset, index) && s.map.tiles[index]!.ownerCityId) { site.shared++; continue; }
        const sharedPlot = cities.some(c => distance(s, c.pos, plot) <= 2);
        if (sharedPlot) site.shared++;
        const weight = sharedPlot ? ring / 2 : ring;
        if (!hasBit(civ.exploredBitset, index)) {
          site.score += 3 * weight; // Neutral yield estimate until this part of the city radius is scouted.
          site.unexplored++;
          if (ring === 1) site.feeding += 0.5;
          continue;
        }
        const rt = s.map.tiles[index]!;
        if (ring === 1 && rt.terrain === 'coast') site.coast = true;
        const yields = tileYields(rt, civ);
        if (yields.food >= 2) site.feeding += weight === ring ? 1 : 0.5;
        let value = yields.food * foodWeight + yields.prod + yields.trade;
        const resource = rt.resource && RESOURCES_BY_ID[rt.resource];
        if (resource && (!resource.revealTech || techs.includes(resource.revealTech))) {
          value += 2;
          (resource.category === 'bonus' ? site.bonuses : resource.category === 'luxury' ? site.luxuries : site.strategics).push(resource.id);
          if (resource.category !== 'bonus' && !civ.resources?.[resource.id] && !site.newResources.includes(resource.id)) site.newResources.push(resource.id);
        }
        if (maritime && rt.terrain === 'coast') value += 2;
        site.score += value * weight;
        if (ring === 1 && hasBit(civ.visibleBitset, index) && rt.hasBarbarianCamp) { site.score -= 12; site.danger = true; }
      }
      site.score -= Math.max(0, feedingPlots - site.feeding) * shortfallPenalty;
      if (site.river) site.score += riverBonus;
      site.score += site.newResources.length * newResourceBonus;
      sites.push(site);
    }
    for (const n of getNeighbors8(p, s.map.width, s.map.height)) {
      const k = getTileIndex(n.x, n.y, s.map.width);
      if (seen.has(k) || blocked.has(k) || distance(s, origin, n) > 12) continue;
      seen.add(k);
      if (!hasBit(civ.exploredBitset, k)) {
        // A frontier is a scouting destination. Do not search through unknown terrain.
        if (!frontier && !hostiles.some(h => distance(s, h.pos, n) <= 1)) frontier = n;
        continue;
      }
      const t = s.map.tiles[k]!;
      const terrain = TERRAIN_BY_ID[t.terrain]!;
      if ((terrain.domain === 'land' || (terrain.embarkTech && techs.includes(terrain.embarkTech))) &&
          (!hasBit(civ.visibleBitset, k) || (!t.hasBarbarianCamp && (!t.ownerCivId || t.ownerCivId === civId))))
        queue.push(n);
    }
  }
  // Stable: equal scores keep search order, so the nearer site found first wins.
  return { sites: sites.map((site, i) => ({ site, i })).sort((a, b) => b.site.score - a.site.score || a.i - b.i).map(e => e.site), frontier };
}

/** The best known city site from `origin`, or a frontier to scout. A civilization without a city settles where it stands if it can. */
export function settleSite(s: GameState, origin: GridCoord, civId: string): GridCoord | undefined {
  const civ = s.civs.find(c => c.id === civId)!;
  const cities = Object.values(s.cities).filter(c => knowsCity(civ, c, s.map.width));
  if (!cities.some(c => c.ownerCivId === civId) && knownSettlementLand(s, civ, origin, cities)) return origin;
  const { sites, frontier } = surveySettleSites(s, origin, civId);
  return sites[0]?.pos ?? frontier;
}
