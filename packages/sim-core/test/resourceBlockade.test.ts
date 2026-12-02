import { expect, it } from 'vitest';
import {
  applyCommand, buildThreatMap, getTileIndex, pairKey, rebuildBorders, recomputeVisibility,
  runAiTurn, selectResourceBlockade, type GameState,
} from '../src/index.js';
import { createUnit } from '../src/systems/units.js';
import { established } from './established.js';

function frontier() {
  const state = established(2026, 36, 36, 2, 'rome', 'Prince');
  const rome = state.civs[0]!, egypt = state.civs[1]!;
  rome.isHuman = false;
  egypt.isHuman = true;
  state.turn = 80;
  state.activeCivIndex = 0;
  state.diplomacy[pairKey(rome.id, egypt.id)] = { met: true, status: 'war', pastWarTurn: 80, contested: 0, deals: [] };
  for (const tile of state.map.tiles) {
    tile.terrain = 'plains';
    tile.resource = null;
    delete tile.hasBarbarianCamp;
  }
  const home = state.cities.city_rome_1!, rival = state.cities.city_egypt_1!;
  home.pos = { x: 5, y: 10 };
  rival.pos = { x: 15, y: 10 };
  rival.cultureTotal = 100;
  rome.unlockedTechs.push('iron_working');
  egypt.unlockedTechs.push('iron_working');
  const iron = state.map.tiles[getTileIndex(12, 10, state.map.width)]!;
  iron.resource = 'iron';
  state.units = {
    guard: createUnit('guard', rome, 'warrior', home.pos),
    patrol: createUnit('patrol', rome, 'warrior', { x: 10, y: 10 }),
    defender: createUnit('defender', egypt, 'warrior', rival.pos),
  };
  rebuildBorders(state);
  recomputeVisibility(state, rome.id);
  return { state, rome, egypt, iron };
}

function nextRomanTurn(state: GameState) {
  while (state.activeCivIndex !== 0 && !state.winner) {
    state = applyCommand(state, { type: 'END_TURN', civId: state.civs[state.activeCivIndex]!.id }).nextState;
  }
  const result = runAiTurn(state);
  expect(result.events.filter(e => e.type === 'COMMAND_REJECTED')).toEqual([]);
  return result.nextState;
}

it('marches a spare regiment to enemy iron, cuts its supply and holds without leaving the capital open', () => {
  const { state, egypt, iron } = frontier();
  expect(egypt.resources?.iron).toBe(1);
  let current = nextRomanTurn(state);
  expect(current.units.patrol!.pos.x).toBe(11);
  current = nextRomanTurn(current);
  expect(current.units.patrol!.pos).toEqual({ x: iron.x, y: iron.y });
  expect(current.civs[1]!.resources?.iron ?? 0).toBe(0);
  current = nextRomanTurn(current);
  expect(current.units.patrol!.fortified).toBe(true);
  expect(current.units.guard!.pos).toEqual(state.cities.city_rome_1!.pos);
  expect(current.cities.city_egypt_1!.ownerCivId).toBe(egypt.id);
  // A scout finds a second Egyptian source. The blockade can no longer deny iron.
  current.map.tiles[getTileIndex(16, 10, current.map.width)]!.resource = 'iron';
  current.units.scout = createUnit('scout', current.civs[0]!, 'scout', { x: 17, y: 10 });
  rebuildBorders(current);
  recomputeVisibility(current, current.civs[0]!.id);
  current = nextRomanTurn(current);
  expect(current.units.patrol!.pos.x).toBeGreaterThan(iron.x);
  expect(current.civs[1]!.resources?.iron).toBe(2);
});

it('uses only revealed, visible supply and stands down for a visible alternative or peace', () => {
  const { state, rome, egypt, iron } = frontier();
  const select = (campaignRival?: string) => selectResourceBlockade(state, rome, [state.units.patrol!], buildThreatMap(state, rome.id), campaignRival);
  expect(select()?.target).toBe(iron);
  expect(select(egypt.id)?.target).toBe(iron);
  expect(select('civ_greece')).toBeUndefined();
  rome.unlockedTechs = rome.unlockedTechs.filter(t => t !== 'iron_working');
  expect(select()).toBeUndefined();
  rome.unlockedTechs.push('iron_working');
  rome.visibleBitset.fill(0);
  expect(select()).toBeUndefined();
  recomputeVisibility(state, rome.id);
  const alternate = state.map.tiles[getTileIndex(16, 10, state.map.width)]!;
  alternate.resource = 'iron';
  rebuildBorders(state);
  expect(select()?.target).toBe(iron); // The second deposit is still behind the fog.
  state.units.scout = createUnit('scout', rome, 'scout', { x: 17, y: 10 });
  recomputeVisibility(state, rome.id);
  expect(select()).toBeUndefined();
  alternate.resource = null;
  state.diplomacy[pairKey(rome.id, egypt.id)]!.status = 'peace';
  expect(select()).toBeUndefined();
});
