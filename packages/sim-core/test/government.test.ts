import { expect, it } from 'vitest';
import { GOVERNMENTS } from '@meridian/content';
import { applyCommand, computeCityYields, getAvailableTechs, restoreGameState, tileYields } from '../src/index.js';
import { established } from './established.js';

it('gates Monarchy behind both branches, including for Rome with its free Code of Laws', () => {
  const state = established(2026);
  const civ = state.civs[0]!;
  const available = () => getAvailableTechs(state, civ.id).map(t => t.id);
  expect(civ.unlockedTechs).toContain('code_of_laws');
  expect(available()).not.toContain('monarchy');
  civ.unlockedTechs.push('currency');
  expect(available()).not.toContain('monarchy');
  civ.unlockedTechs.push('masonry');
  expect(available()).toContain('monarchy');
});

it('requires an unlocked government, replaces its benefit, and preserves adoption on reload', () => {
  let state = established(2026);
  const civId = state.civs[0]!.id;
  const home = state.cities.city_rome_1!;
  const adopt = (governmentId: string) => applyCommand(state, {type:'ADOPT_GOVERNMENT', civId, governmentId});
  expect(restoreGameState(JSON.parse(JSON.stringify(state))).civs[0]!.governmentId).toBeUndefined();
  expect(adopt('monarchy').events[0]?.type).toBe('COMMAND_REJECTED');
  state.civs[0]!.unlockedTechs.push('monarchy','democracy');
  const base = computeCityYields(state, home);
  for (const gov of GOVERNMENTS) {
    const result = adopt(gov.id);
    expect(result.events).toEqual([{type:'GOVERNMENT_ADOPTED', civId, governmentId:gov.id}]);
    state = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
    const key = gov.yieldType === 'production' ? 'prod' : gov.yieldType;
    expect(computeCityYields(state, home)).toEqual({...base, [key]: base[key] + gov.amount});
  }
  state.civs[0]!.governmentId = 'missing';
  expect(() => restoreGameState(state)).toThrow();
});

it('pays the Engineering trade bonus only on roaded river tiles', () => {
  const state = established(2026), civ = state.civs[0]!;
  const tile = { ...state.map.tiles[0]!, hasRoad:true, hasRiver:true };
  const base = tileYields(tile, civ).trade;
  civ.unlockedTechs.push('engineering');
  expect(tileYields(tile, civ).trade).toBe(base + 1);
  expect(tileYields({...tile, hasRoad:false}, civ).trade).toBe(base);
  expect(tileYields({...tile, hasRiver:false}, civ).trade).toBe(base);
});
