import { CIVS_BY_ID } from '@meridian/content';
import {
  getNeighbors8,
  getTileIndex,
  getTileVisibility,
  knowsCity,
  loyaltyOutlook,
  type City,
  type GameState,
  type Tile,
} from '@meridian/sim-core';

export function frontierClaims(state: GameState, city: City) {
  const viewer = state.civs.find((c) => c.isHuman)!;
  const { width, height, tiles } = state.map;
  const groups = new Map<
    string,
    { name: string; nation: string; color: string; mark: string; source?: City; plots: Tile[] }
  >();
  for (const p of getNeighbors8(city.pos, width, height)) {
    const tile = tiles[getTileIndex(p.x, p.y, width)]!;
    if (getTileVisibility(viewer, p.x, p.y, width) === 'UNEXPLORED') continue;
    const candidate = tile.ownerCityId ? state.cities[tile.ownerCityId] : undefined;
    const source = candidate && knowsCity(viewer, candidate, width) ? candidate : undefined;
    const civ = state.civs.find((c) => c.id === tile.ownerCivId);
    const def = civ && CIVS_BY_ID[civ.templateId];
    const key = source?.id ?? tile.ownerCivId ?? 'unclaimed';
    let group = groups.get(key);
    if (!group) {
      group = {
        source,
        name: source?.name ?? (civ ? 'Unidentified settlement' : 'Unclaimed land'),
        nation: def?.name ?? '',
        color: def?.color ?? '#817762',
        mark: String.fromCharCode(65 + groups.size),
        plots: [],
      };
      groups.set(key, group);
    }
    group.plots.push(tile);
  }
  return [...groups.values()];
}
// A rendered snapshot can be painted many times while the camera moves.
const forecasts = new WeakMap<GameState, Map<string, ReturnType<typeof loyaltyOutlook>>>();
export function cityOutlook(state: GameState, city: City) {
  let cities = forecasts.get(state);
  if (!cities) forecasts.set(state, (cities = new Map()));
  let report = cities.get(city.id);
  if (!report) cities.set(city.id, (report = loyaltyOutlook(state, city)));
  return report;
}
function node(tag: string, text: string) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
export function renderLoyalty(state: GameState, city: City, onMap: (target: City) => void) {
  const outlook = cityOutlook(state, city);
  const groups = frontierClaims(state, city);
  const viewer = state.civs.find((c) => c.isHuman)!;
  const nation = (id: string) => CIVS_BY_ID[state.civs.find((c) => c.id === id)!.templateId]!.name;
  const delta = outlook.projected - city.loyalty;
  const rival = outlook.rival && nation(outlook.rival);
  const turns = outlook.loss ? Math.ceil(city.loyalty / outlook.loss) : 0;
  const summary = document.getElementById('loyalty-outlook')!;
  summary.replaceChildren(
    node(
      'strong',
      city.isCapital
        ? 'Capital protection'
        : delta < 0
          ? 'Loyalty falling'
          : delta > 0
            ? 'Loyalty recovering'
            : 'Loyalty holding',
    ),
    node(
      'p',
      city.isCapital
        ? 'A capital stays loyal to its owner. Its land claims still count around other cities.'
        : 'Next loyalty check · ' +
            city.loyalty +
            ' → ' +
            outlook.projected +
            ' / 100' +
            (outlook.loss
              ? '. At this rate the city joins ' +
                rival +
                ' in ' +
                turns +
                (turns === 1 ? ' turn.' : ' turns.')
              : '.'),
    ),
  );
  const factors = document.getElementById('loyalty-factors')!;
  factors.replaceChildren();
  if (!city.isCapital) {
    const leading = outlook.contenders[0];
    factors.append(
      node(
        'p',
        rival
          ? rival +
              ' controls ' +
              leading![1] +
              ' adjoining plots. Its nearby cities project ' +
              outlook.rivalCulture +
              ' culture onto this town against ' +
              outlook.homeCulture +
              ' from yours.'
          : leading
            ? nation(leading[0]) +
              ' controls ' +
              leading[1] +
              ' adjoining plots. One rival needs three to exert loyalty pressure (allies and declared friends never do).'
            : 'No rival holds an adjoining plot. One rival needs three to exert loyalty pressure (allies and declared friends never do).',
      ),
    );
    if (rival)
      factors.append(
        node(
          'p',
          'Culture pressure · ' +
            Math.max(0, outlook.culturalPressure) +
            ' before defenses. Each garrisoned combat unit offsets 3 (up to 6). Loss is capped at 15 before building protection.',
        ),
      );
    factors.append(
      node(
        'p',
        'Garrison · ' +
          outlook.garrison +
          ' combat ' +
          (outlook.garrison === 1 ? 'unit' : 'units') +
          ' (' +
          outlook.garrisonProtection +
          ' protection). Buildings · ' +
          outlook.buildingProtection +
          ' protection.',
      ),
    );
    if (outlook.loss)
      factors.append(
        node(
          'p',
          'Station a combat unit here to offset pressure.' +
            (city.buildings.includes('courthouse') ? '' : ' A Courthouse also helps protect the city.'),
        ),
      );
  }
  const chart = document.getElementById('loyalty-chart')!;
  chart.replaceChildren();
  function plot(tile: Tile, mark: string, color: string, label: string) {
    const width = state.map.width;
    const dx = tile.x - city.pos.x - Math.round((tile.x - city.pos.x) / width) * width,
      dy = tile.y - city.pos.y;
    const cell = node('div', '');
    cell.className = 'loyalty-plot';
    cell.style.left = ((dx - dy + 2) * 100) / 6 + '%';
    cell.style.top = ((dx + dy + 2) * 100) / 6 + '%';
    cell.style.backgroundImage = 'url(/assets/terrain_connected/portraits/' + tile.terrain + '.png)';
    const seal = node('b', mark);
    seal.style.setProperty('--claim', color);
    cell.append(seal);
    cell.title = label;
    cell.setAttribute('role', 'img');
    cell.setAttribute('aria-label', label);
    chart.append(cell);
  }
  plot(
    state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!,
    '◆',
    '#493719',
    city.name + ' · city center',
  );
  const legend = document.getElementById('loyalty-claims')!;
  legend.replaceChildren();
  for (const g of groups) {
    const label = g.name + (g.nation ? ' · ' + g.nation : '');
    for (const tile of g.plots) plot(tile, g.mark, g.color, label);
    const row = node('li', ''),
      mark = node('b', g.mark);
    mark.style.setProperty('--claim', g.color);
    row.append(
      mark,
      node('span', label),
      node('strong', g.plots.length + ' ' + (g.plots.length === 1 ? 'plot' : 'plots')),
    );
    legend.append(row);
  }
  const locate = document.getElementById('loyalty-locate')!;
  locate.onclick = () => onMap(city);
  const reach = document.getElementById('loyalty-reach')!;
  reach.replaceChildren();
  for (const target of Object.values(state.cities)) {
    if (target.ownerCivId === city.ownerCivId || !knowsCity(viewer, target, state.map.width)) continue;
    const claims = frontierClaims(state, target);
    const count = claims.find((g) => g.source?.id === city.id)?.plots.length;
    if (!count) continue;
    const total = claims
      .filter((g) => g.plots[0]?.ownerCivId === city.ownerCivId)
      .reduce((n, g) => n + g.plots.length, 0);
    const button = document.createElement('button');
    button.className = 'hud-btn';
    button.textContent = 'Locate ' + target.name;
    button.onclick = () => onMap(target);
    const condition = target.isCapital ? 'This capital is protected.' :
      total >= 3 ? 'Those claims meet the three-plot requirement for loyalty pressure.' :
      'Three claims from your empire are needed for loyalty pressure.';
    const footprint = `${city.name} claims ${count} adjoining ${count === 1 ? 'plot' : 'plots'} at ${target.name}.`;
    reach.append(node('p', `${footprint} Your empire holds ${total} in sight. ${condition}`), button);
  }
  if (!reach.children.length)
    reach.append(node('p', 'This city holds no surveyed plots beside a known foreign city.'));
}
