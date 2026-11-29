import {expect, it} from 'vitest';
import {applyCommand, pairKey, relation, relationshipFactors, restoreGameState, surpriseWarTarget, TRADE_DURATION} from '../src/index.js';
import {established} from './established.js';

function frontier(ranged = false) {
  const state = established(2026, 36, 36, 5);
  const [player, victim, ally, enemy] = state.civs;
  const unit = Object.values(state.units).find(u => u.ownerCivId === player!.id && u.typeId === 'warrior')!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === victim!.id)!;
  city.pos = {x:12, y:12};
  unit.pos = {x:ranged ? 10 : 11, y:12};
  const target = state.map.tiles[12 * state.map.width + 12]!;
  target.terrain = 'grassland';
  state.map.tiles[12 * state.map.width + unit.pos.x]!.terrain = 'grassland';
  if (ranged) unit.typeId = 'archer';
  unit.movesLeft = 1;
  player!.visibleBitset.fill(-1);
  for (const a of [player!, victim!, ally!, enemy!]) for (const b of [player!, victim!, ally!, enemy!]) {
    if (a !== b) state.diplomacy[pairKey(a.id,b.id)] = {met:true, status:'peace', deals:[], contested:0};
  }
  relation(state, ally!.id, victim!.id).status = 'alliance';
  relation(state, enemy!.id, victim!.id).status = 'war';
  const pact = relation(state, player!.id, victim!.id);
  Object.assign(pact, {status:'alliance', friendshipUntil:30, treaty:true, delegations:[player!.id]});
  const cmd = {type:'ATTACK_TILE' as const, attackerId:unit.id, target:city.pos, surpriseWarOn:victim!.id};
  return {state, unit, cmd, player:player!, victim:victim!, ally:ally!, enemy:enemy!};
}

it.each([false,true])('confirms a surprise strike on an allied city, including ranged combat (%s)', ranged => {
  const {state,unit,cmd,player,victim,ally,enemy} = frontier(ranged);
  expect(surpriseWarTarget(state, unit, cmd.target)).toBe(victim.id);
  const {nextState,events} = applyCommand(state,cmd);
  expect(events[0]).toMatchObject({type:'DIPLOMACY_CHANGED',action:'DECLARE_WAR'});
  expect(events.some(e => e.type === (ranged ? 'RANGED_ATTACK_RESOLVED' : 'COMBAT_RESOLVED'))).toBe(true);
  expect(relation(state,player.id,victim.id).status).toBe('alliance');
  expect(relation(nextState,player.id,victim.id)).toMatchObject({status:'war',treaty:false,deals:[]});
  expect(relation(nextState,player.id,victim.id).friendshipUntil).toBeUndefined();
  const loaded = restoreGameState(structuredClone(nextState));
  expect(relationshipFactors(loaded, ally.id, player.id)['Surprise Wars']).toBe(-4);
  expect(relationshipFactors(loaded, enemy.id, player.id)['Surprise Wars']).toBe(1);
  expect(relationshipFactors(loaded, player.id, ally.id)['Surprise Wars']).toBe(0);
  loaded.turn += TRADE_DURATION;
  expect(relationshipFactors(loaded, ally.id, player.id)['Surprise Wars']).toBe(0);
});

it('keeps peace if the target is hidden, out of reach, changed owner, or the attack was unconfirmed', () => {
  const {state,unit,cmd,ally,player,victim} = frontier();
  for (const invalid of [{...cmd, surpriseWarOn:undefined}, {...cmd,surpriseWarOn:ally.id},
    {...cmd,target:{x:13, y:12}}]) expect(applyCommand(state,invalid).events[0]?.type).toBe('COMMAND_REJECTED');
  player.visibleBitset.fill(0);
  const result = applyCommand(state,cmd);
  expect(result.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(relation(result.nextState,player.id,victim.id).status).toBe('alliance');
  expect(result.nextState.units[unit.id]!.movesLeft).toBe(1);
});
