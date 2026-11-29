import { expect, it } from 'vitest';
import { SCENARIOS } from '@meridian/content';
import { applyCommand, canContinueConquest, checkVictory, createScenarioGame, chebyshevDistance, findPath, restoreGameState,
  runAiTurn, scenarioProgress, type GameCommand, type GameState } from '../src/index.js';

for (const scenario of SCENARIOS) {
  it('can play ' + scenario.name + ' from briefing to victory with ordinary orders', () => {
    let state = createScenarioGame(scenario.id);
    const player = state.civs[0]!;
    const order = (cmd: GameCommand) => {
      const result = applyCommand(state, cmd);
      expect(result.events.find(e => e.type === 'COMMAND_REJECTED'), JSON.stringify(cmd)).toBeUndefined();
      state = result.nextState;
    };
    expect(state).toEqual(createScenarioGame(scenario.id));
    expect(scenarioProgress(state).every(g => g.done)).toBe(false);
    if (scenario.id === 'granaries') {
      order({type:'SET_CITY_FOCUS', cityId:'city_egypt_1', focus:'food'});
      order({type:'QUEUE_PRODUCTION', cityId:'city_egypt_1', kind:'building', id:'granary'});
    }
    if (scenario.id === 'soundings') order({type:'SELECT_TECH',civId:player.id,techId:'celestial_navigation'});
    for (let turn = 0; turn < 60 && !state.winner; turn++) {
      if (scenario.id === 'standards' && !scenarioProgress(state)[1]!.done) {
        for (const unit of Object.values(state.units).filter(u => u.ownerCivId === player.id && ['archer','swordsman'].includes(u.typeId))
          .sort((a,b) => a.typeId.localeCompare(b.typeId))) {
          const target = state.cities.city_greece_1!.pos;
          if (unit.typeId === 'archer' && state.map.tiles[target.y*state.map.width+target.x]!.siteDefenseHp === 0) continue;
          if (!scenarioProgress(state)[1]!.done) order({type:'ATTACK_TILE',attackerId:unit.id,target});
        }
      }
      const settler = state.units.expedition_4;
      if (scenario.id === 'standards' && settler && !settler.march) {
        const target = state.cities.city_greece_1!.pos;
        const sites = state.map.tiles.filter(t => !t.ownerCivId && !['coast','ocean','mountain'].includes(t.terrain) &&
          chebyshevDistance(t,target,state.map.width) <= 4 &&
          Object.values(state.cities).every(c => chebyshevDistance(t,c.pos,state.map.width) > 2));
        const route = sites.map(t => findPath(state,settler.id,t)).filter(r => r !== null).sort((a,b) => a.totalCost-b.totalCost)[0];
        expect(route).toBeTruthy();
        if (route!.path.length) order({type:'MOVE_UNIT',unitId:settler.id,path:route!.path,queue:true});
        else order({type:'FOUND_CITY',settlerId:settler.id});
      }
      if (scenario.id === 'soundings' && state.civs[0]!.unlockedTechs.includes('celestial_navigation')) {
        const ship = state.units.expedition_0!;
        if (!ship.march && !scenarioProgress(state).every(g => g.done)) {
          const destination = state.map.tiles.filter(t => t.terrain === 'ocean' && t.y >= 15)
            .map(t => findPath(state,ship.id,t)).find(route => route?.path.length);
          expect(destination).toBeTruthy();
          order({type:'MOVE_UNIT',unitId:ship.id,path:destination!.path,queue:true});
        }
      }
      order({type:'END_TURN',civId:player.id});
      while (!state.winner && !state.civs[state.activeCivIndex]!.isHuman) state = runAiTurn(state).nextState;
      if (turn === 0) state = restoreGameState(JSON.parse(JSON.stringify(state)));
    }
    expect(state.winner,JSON.stringify(scenarioProgress(state))).toEqual({civId:player.id,victoryType:'scenario'});
    expect(restoreGameState(JSON.parse(JSON.stringify(state))).winner).toEqual(state.winner);
    expect(canContinueConquest(state)).toBe(false);
  }, 15000);
}
it('keeps normal victories out of a scenario and rejects unknown scenario saves', () => {
  const state: GameState = createScenarioGame('granaries');
  for (const city of Object.values(state.cities)) city.ownerCivId = state.civs[0]!.id;
  expect(checkVictory(state,state.civs[0]!)).toEqual([]);
  expect(() => restoreGameState({...state,scenarioId:'missing'} as unknown as GameState)).toThrow();
});
