import { BUILDINGS_BY_ID, CIVS_BY_ID } from '@meridian/content';
import { ECONOMIC_TARGET, economicWorth, knowsCity, relation, type Civilization, type GameState, type GridCoord } from '@meridian/sim-core';

export interface RivalDeadline {
  path: 'tech' | 'economic';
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
      rows.push({
        path: 'tech', title: name + ' · Ship arrives on turn ' + rival.arrivalTurn, turn: rival.arrivalTurn,
        rule: 'Capture the launcher’s original capital before arrival.',
        location: knowsCity(viewer, original, state.map.width) ? {name: original.name, pos: original.pos} : undefined,
      });
    }
    const bank = Object.values(state.cities).find(city => city.ownerCivId === rival.id && city.isCapital &&
      city.productionQueue[0]?.id === 'world_bank');
    if (!bank) continue;
    const funded = economicWorth(rival) >= ECONOMIC_TARGET;
    const remaining = BUILDINGS_BY_ID.world_bank!.cost - (bank.bankTurns ?? 0);
    const due = state.turn + Math.max(0, remaining - 1) + Number(seat < state.activeCivIndex);
    rows.push({
      path: 'economic', title: name + (funded ? ' · World Bank due on turn ' + due : ' · World Bank funding interrupted'),
      turn: funded ? due : undefined,
      rule: 'Capture the builder’s capital or delay the opening by cutting its net worth below ' + ECONOMIC_TARGET.toLocaleString('en-US') + ' gold.',
      location: knowsCity(viewer, bank, state.map.width) ? {name: bank.name, pos: bank.pos} : undefined,
    });
  }
  return rows.sort((a,b) => (a.turn ?? Infinity) - (b.turn ?? Infinity));
}
