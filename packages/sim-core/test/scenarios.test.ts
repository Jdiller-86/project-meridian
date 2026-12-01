import { expect, it } from 'vitest';
import { SCENARIOS } from '@meridian/content';
import { applyCommand, canContinueConquest, checkVictory, createScenarioGame, chebyshevDistance, findPath, restoreGameState,
  railwayQuote, runAiTurn, scenarioProgress, type GameCommand, type GameState } from '../src/index.js';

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
    const home = 'city_' + scenario.player + '_1';
    const partner = 'city_' + scenario.rival + '_1';
    const second = 'city_' + scenario.player + '_scenario';
    // A city program rests between performances; wait for it like a player would.
    const produce = (cityId:string,kind:'building'|'project'|'wonder',id:string) =>
      (state.cities[cityId]?.programReadyTurn?.[id] ?? 0) <= state.turn && order({type:'QUEUE_PRODUCTION',cityId,kind,id});
    switch (scenario.id) {
      case 'shrines':
        order({type:'FOUND_CITY',settlerId:'expedition_0'});
        for (const city of Object.values(state.cities).filter(c => c.ownerCivId === player.id)) produce(city.id,'building','temple');
        break;
      case 'riders':
        order({type:'FORM_ARMY',tile:state.units.expedition_0!.pos,unitTypeId:'horseman'});
        {
          const army = Object.values(state.units).find(u => u.isArmy)!;
          const road = findPath(state,army.id,{x:11,y:4})!;
          order({type:'MOVE_UNIT',unitId:army.id,path:road.path,queue:true});
        }
        break;
      case 'compact':
        order({type:'SEND_DELEGATION',civId:player.id,targetCivId:state.civs[1]!.id});
        produce(home,'project','caravan');
        break;
      case 'cipher':
        order({type:'SELECT_TECH',civId:player.id,techId:'code_of_laws'});
        order({type:'SPY_MISSION',civId:player.id,rivalId:state.civs[1]!.id,cityId:partner,mission:'research'});
        break;
      case 'exchange': produce(home,'building','market'); break;
      case 'railway': order({type:'SEND_CARAVAN',cityId:home,destinationId:second}); break;
      case 'flight':
        produce(home,'wonder','fuel'); produce(second,'wonder','habitat');
        produce(home,'wonder','propulsion'); produce(second,'wonder','life_support');
        break;
    }
    for (let turn = 0; turn < 60 && !state.winner; turn++) {
      const city = state.cities[home]!;
      if (scenario.id === 'shrines' && city.buildings.includes('temple') && !city.productionQueue.length) produce(home,'project','arts_festival');
      if (scenario.id === 'compact' && city.caravans && !city.tradeRoutes?.length) {
        order({type:'SEND_CARAVAN',cityId:home,destinationId:partner});
        order({type:'DECLARE_FRIENDSHIP',civId:player.id,targetCivId:state.civs[1]!.id});
      }
      if (scenario.id === 'cipher' && !city.productionQueue.length && !city.buildings.includes('courthouse') && state.civs[0]!.unlockedTechs.includes('code_of_laws')) produce(home,'building','courthouse');
      if (scenario.id === 'exchange' && !city.productionQueue.length && city.buildings.includes('market')) produce(home,'project','trade_fair');
      if (scenario.id === 'railway') {
        const route = city.tradeRoutes?.[0];
        if (route && !route.buildingRail && !railwayQuote(state,city,route).reason) order({type:'COMMISSION_RAILWAY',cityId:home,destinationId:second});
      }
      if (scenario.id === 'riders' && !scenarioProgress(state)[1]!.done) {
        const site = scenario.setup!.camp!;
        for (const unit of [state.units.expedition_3,Object.values(state.units).find(u => u.isArmy)]) {
          if (unit && unit.movesLeft && (unit.typeId === 'archer' || chebyshevDistance(unit.pos,site,state.map.width) === 1) &&
            (unit.isArmy || state.map.tiles[site.y*state.map.width+site.x]!.siteDefenseHp !== 0)) order({type:'ATTACK_TILE',attackerId:unit.id,target:site});
        }
      }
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
      for (let seats = 0; !state.winner && !state.civs[state.activeCivIndex]!.isHuman; seats++) {
        expect(seats,'AI turn did not return to the player').toBeLessThan(state.civs.length);
        state = runAiTurn(state).nextState;
      }
      if (turn === 0) state = restoreGameState(JSON.parse(JSON.stringify(state)));
    }
    expect(state.winner,JSON.stringify(scenarioProgress(state))).toEqual({civId:player.id,victoryType:'scenario'});
    expect(state.victoryTurn).toBeLessThanOrEqual(scenario.distinctionTurn);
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
