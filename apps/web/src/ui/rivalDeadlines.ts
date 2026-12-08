import { CIVS_BY_ID } from '@meridian/content';
import { economicClock, knowsCity, relation, type Civilization, type GameState, type GridCoord } from '@meridian/sim-core';

export interface RivalDeadline {
  path: 'tech' | 'economic' | 'cultural';
  title: string;
  rule: string;
  turn?: number;
  location?: { name: string; pos: GridCoord };
}

/** Both final projects are announced to every court. Only charted capitals can be located. */
export function rivalDeadlines(state: GameState, viewer: Civilization, includeViewer = false): RivalDeadline[] {
  if (state.scenarioId || state.conquestOnly || state.winner) return [];
  const rows: RivalDeadline[] = [];
  for (const [seat, rival] of state.civs.entries()) {
    if ((!includeViewer && rival.id === viewer.id) || rival.templateId === 'barbarians') continue;
    const name = rival.id === viewer.id || relation(state, viewer.id, rival.id).met ? CIVS_BY_ID[rival.templateId]!.name : 'A distant civilization';
    const original = state.cities['city_' + rival.templateId + '_1'];
    if (rival.arrivalTurn !== undefined && original?.ownerCivId === rival.id) {
      const delayed = rival.launchDelayTotal ? ` (sabotaged +${rival.launchDelayTotal}t)` : '';
      rows.push({
        path: 'tech', title: name + ' · Ship arrives on turn ' + rival.arrivalTurn + delayed, turn: rival.arrivalTurn,
        rule: 'Capture the launcher’s original capital before arrival, or sabotage the launch site with a spy.',
        location: knowsCity(viewer, original, state.map.width) ? {name: original.name, pos: original.pos} : undefined,
      });
    }
    if (rival.unAssemblyTurn !== undefined) {
      const unCity = Object.values(state.cities).find(c => c.ownerCivId === rival.id && c.wonders?.includes('united_nations'));
      const vetoed = rival.unVetoDelayTotal ? ` (vetoed +${rival.unVetoDelayTotal}t)` : '';
      rows.push({
        path: 'cultural', title: name + ' · UN Assembly votes on turn ' + rival.unAssemblyTurn + vetoed, turn: rival.unAssemblyTurn,
        rule: 'Capture the United Nations city or veto the assembly with an allied court.',
        location: unCity && knowsCity(viewer, unCity, state.map.width) ? { name: unCity.name, pos: unCity.pos } : undefined,
      });
    }
    const clock = economicClock(state, rival.id);
    if (!clock || clock.remaining > 2) continue;
    const bank = Object.values(state.cities).find(city => city.ownerCivId === rival.id && city.isCapital &&
      city.wonders?.includes('world_bank'));
    const needLabel = clock.remaining === 1 ? 'needs 1 more branch' : `needs ${clock.remaining} more branches`;
    const due = clock.nextReadyTurn !== undefined ? ` · next opens turn ${clock.nextReadyTurn}` : '';
    rows.push({
      path: 'economic',
      title: name + ' · World Bank ' + needLabel + due,
      turn: clock.remaining <= 1 ? clock.nextReadyTurn : undefined,
      rule: 'Capture their World Bank capital, embargo to delay openings and raise branch prices, or expel an opening branch.',
      location: bank && knowsCity(viewer, bank, state.map.width) ? { name: bank.name, pos: bank.pos } : undefined,
    });
  }
  return rows.sort((a,b) => (a.turn ?? Infinity) - (b.turn ?? Infinity));
}
