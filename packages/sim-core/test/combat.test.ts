import { established } from './established.js';
import { describe, expect, it } from 'vitest';
import { POSITION_DEFENSE } from '@meridian/content';
import { applyCommand } from '../src/commands/applyCommand.js';
import { pairKey, recomputeVisibility, restoreGameState, runAiTurn } from '../src/index.js';
import { getTileIndex } from '../src/grid/iso.js';
import { getReachableTiles } from '../src/systems/pathfinding.js';
import { computeExactWinProbability, previewCombat } from '../src/systems/combat.js';

describe('Civ Rev 2 stacking, FORM_ARMY, and combat', () => {
  it('shoots visible units across two wrapped diagonal tiles without moving, retaliating or occupying', () => {
    const state = established(2026);
    const archer = state.units.unit_rome_warrior_1!;
    archer.typeId = 'archer';
    archer.pos = {x:1,y:4};
    state.map.tiles[getTileIndex(1,4,state.map.width)]!.terrain = 'plains';
    const target = {x:state.map.width-1,y:6};
    const guard = {...archer, id:'guard', typeId:'warrior', pos:target, ownerCivId:'civ_barbarians', hp:3};
    state.units = {[archer.id]:archer, guard};
    state.civs[0]!.visibleBitset.fill(-1);
    state.map.tiles[getTileIndex(0,5,state.map.width)]!.terrain = 'mountain';
    state.map.tiles[getTileIndex(target.x,target.y,state.map.width)]!.terrain = 'grassland';
    const cmd = {type:'ATTACK_TILE', attackerId:archer.id, target} as const;
    const aim = () => getReachableTiles(state, archer.id).get(target.x + ',' + target.y);
    expect(aim()?.shot).toBe(true);
    expect(previewCombat(state, archer.id, target)).toMatchObject({shot:{hitProbability:50, damage:2}, winProbability:0});
    state.rngState = 149;
    const hit = applyCommand(state, cmd);
    expect(hit.events[0]).toMatchObject({type:'RANGED_ATTACK_RESOLVED', damage:2, defenderHpAfter:1});
    expect(hit.nextState.units[archer.id]).toMatchObject({hp:archer.hp, pos:archer.pos, movesLeft:0});
    expect(applyCommand(hit.nextState, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
    state.rngState = 5;
    expect(applyCommand(state, cmd).events[0]).toMatchObject({type:'RANGED_ATTACK_RESOLVED', damage:0, defenderHpAfter:3});
    state.rngState = 149;
    guard.hp = 1;
    const kill = applyCommand(state, cmd);
    expect(kill.nextState.units.guard).toBeUndefined();
    expect(kill.nextState.units[archer.id]!.pos).toEqual(archer.pos);
    state.civs[0]!.visibleBitset.fill(0);
    expect(aim()?.isAttackTarget).toBeFalsy();
    expect(applyCommand(state, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
    state.civs[0]!.visibleBitset.fill(-1);
    guard.ownerCivId = state.civs[1]!.id;
    expect(aim()?.isAttackTarget).toBeFalsy();
    expect(applyCommand(state, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
    guard.ownerCivId = 'civ_barbarians';
    archer.pos.y--;
    expect(aim()?.isAttackTarget).toBeFalsy();
    expect(applyCommand(state, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it.each([
    ['grassland', 'warrior', 0, 0, 1, 1, 58, true],
    ['forest', 'warrior', 0, 0.2, 1, 1.2, 58, false],
    ['hills', 'warrior', 0, 0.25, 1, 1.25, 58, false],
    ['plains', 'warrior', 0, 0, 1, 1, 58, true],
    ['grassland', 'horseman', 0, 0, 2, 1, 5, false],
    ['plains', 'horseman', 0.25, 0, 2.5, 1, 5, true],
    ['plains', 'tank', 0.25, 0, 15, 1, 58, true],
    ['coast', 'galley', 0, 0.05, 1, 1.05, 58, false],
    ['ocean', 'galley', 0, 0, 1, 1, 58, true],
  ] as const)('applies %s terrain to the preview and resolved %s attack', (terrain, unit, attackBonus, defenseBonus, attack, defense, roll, wins) => {
    const state = established(2026);
    const attacker = state.units.unit_rome_warrior_1!;
    if (unit === 'galley') state.civs.find(civ => civ.id === attacker.ownerCivId)!.unlockedTechs.push('celestial_navigation', 'navigation');
    attacker.typeId = unit;
    attacker.hp = 1;
    attacker.pos = {x:0,y:1};
    const target = {x:1,y:1};
    const defender = {...attacker, id:'guard', pos:target, ownerCivId:'civ_barbarians', typeId:unit === 'galley' ? 'galley' : 'warrior'};
    state.units = {[attacker.id]:attacker, guard:defender};
    state.map.tiles[getTileIndex(0,1,state.map.width)]!.terrain = unit === 'galley' ? 'coast' : 'plains';
    state.map.tiles[getTileIndex(1,1,state.map.width)]!.terrain = terrain;
    state.rngState = roll;
    const odds = previewCombat(state, attacker.id, target)!;
    expect(odds.terrain).toEqual({id:terrain, attackBonus, defenseBonus});
    expect([odds.attackerEffective, odds.defenderEffective]).toEqual([attack, defense]);
    // Both units have one hit point. The same roll can decide differently on different ground.
    expect(odds.winProbability).toBeCloseTo(100 * attack / (attack + defense));
    const result = applyCommand(state, {type:'ATTACK_TILE', attackerId:attacker.id, target});
    expect(result.events).toContainEqual(expect.objectContaining({type:'COMBAT_RESOLVED', attackerWon:wins, terrain:odds.terrain}));
  });

  it('merges 3 identical Warriors into a 10-HP Army', () => {
    const state = established(2026);
    const w1 = state.units['unit_rome_warrior_1']!;
    const res = applyCommand(state, {
      type: 'FORM_ARMY',
      tile: w1.pos,
      unitTypeId: 'warrior',
    });

    expect(res.events[0]?.type).toBe('ARMY_FORMED');
    const remainingWarriors = Object.values(res.nextState.units).filter(
      (u) => u.ownerCivId === 'civ_rome' && u.typeId === 'warrior',
    );
    expect(remainingWarriors).toHaveLength(1);
    expect(remainingWarriors[0]!.isArmy).toBe(true);
    expect(remainingWarriors[0]!.hp).toBe(10);
    expect(remainingWarriors[0]!.maxHp).toBe(10);
  });

  it('computes exact analytical win probability and resolves deterministic combat', () => {
    expect(computeExactWinProbability(6, 6, 0.5)).toBeCloseTo(0.5, 5);
    expect(computeExactWinProbability(6, 6, 0.75)).toBeGreaterThan(0.85);

    const state = established(2026);
    const w1 = state.units['unit_rome_warrior_1']!;
    const target = { x: (w1.pos.x + 1) % state.map.width, y: w1.pos.y };
    state.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!.terrain = 'grassland';
    state.units['enemy_1'] = {
      id: 'enemy_1',
      typeId: 'warrior',
      ownerCivId: 'civ_barbarians',
      pos: target,
      hp: 6,
      maxHp: 6,
      movesLeft: 1,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: false,
      cargoUnitIds: [],
    };

    const preview = previewCombat(state, w1.id, target);
    expect(preview).not.toBeNull();
    expect(preview!.winProbability).toBe(50);

    const nonAdj = applyCommand(state, {
      type: 'ATTACK_TILE',
      attackerId: w1.id,
      target: { x: (w1.pos.x + 3) % state.map.width, y: w1.pos.y },
    });
    expect(nonAdj.events[0]?.type).toBe('COMMAND_REJECTED');

    const resA = applyCommand(state, { type: 'ATTACK_TILE', attackerId: w1.id, target });
    const resB = applyCommand(state, { type: 'ATTACK_TILE', attackerId: w1.id, target });
    expect(resA.events).toEqual(resB.events);
    expect(resA.nextState).toEqual(resB.nextState);
  });

  it('exposes camp guards after clearing a stack and pays the camp reward only on occupation', () => {
    const state = established(2026);
    const attacker = state.units.unit_rome_warrior_1!;
    const second = state.units.unit_rome_warrior_2!;
    const target = { x: 1, y: 1 };
    attacker.pos = second.pos = { x: 0, y: 1 };
    state.map.tiles[getTileIndex(0,1,state.map.width)]!.terrain = 'plains';
    attacker.typeId = 'tank';
    const tile = state.map.tiles[getTileIndex(1, 1, state.map.width)]!;
    tile.terrain = 'plains';
    tile.hasBarbarianCamp = true;
    state.units.guard = { ...attacker, id: 'guard', pos: target, typeId: 'warrior', hp: 1, ownerCivId: 'civ_barbarians' };
    state.units.captive = { ...state.units.guard, id: 'captive', typeId: 'settler' };
    const attack = (id: string) => ({ type: 'ATTACK_TILE' as const, attackerId: id, target });
    const firstAttack = applyCommand(state, attack(attacker.id));
    const first = firstAttack.nextState;
    expect(firstAttack.events.some(e => e.type === 'SITE_DISCOVERED')).toBe(false);
    expect(first.units.guard).toBeUndefined();
    expect(first.map.tiles[getTileIndex(1, 1, state.map.width)]!.hasBarbarianCamp).toBe(true);
    expect(first.civs[0]!.gold).toBe(state.civs[0]!.gold);
    expect(previewCombat(first, second.id, target)).toMatchObject({terrain:null, winProbability:100});
    const lastAttack = applyCommand(first, attack(second.id));
    expect(lastAttack.events.some(e => e.type === 'SITE_DISCOVERED')).toBe(false);
    expect(lastAttack.nextState.civs[0]!.gold).toBe(state.civs[0]!.gold + 30);
    const third = lastAttack.nextState.units.unit_rome_warrior_3!;
    third.pos = {x:0,y:1};
    third.typeId = 'tank';
    const lastDefense = applyCommand(lastAttack.nextState, attack(third.id));
    const final = lastDefense.nextState;
    expect(lastDefense.events.filter(e => e.type === 'SITE_DISCOVERED')).toEqual([{
      type: 'SITE_DISCOVERED', site: 'camp', civId: attacker.ownerCivId, pos: target, reward: { kind: 'gold', amount: 25 },
    }]);
    expect(final.units[third.id]!.pos).toEqual(target);
    expect(final.map.tiles[getTileIndex(1, 1, state.map.width)]!.hasBarbarianCamp).toBe(false);
    expect(final.civs[0]!.gold).toBe(state.civs[0]!.gold + 55);
  });

  it('supports cavalry withdrawal when Horseman drops to 1 HP', () => {
    const state = established(2026);
    const start = { x: 10, y: 10 };
    const target = { x: 11, y: 10 };
    state.map.tiles[getTileIndex(target.x, target.y, state.map.width)]!.terrain = 'hills';

    state.units['horse_1'] = {
      id: 'horse_1',
      typeId: 'horseman',
      ownerCivId: 'civ_rome',
      pos: start,
      hp: 2,
      maxHp: 6,
      movesLeft: 2,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: false,
      cargoUnitIds: [],
    };
    state.units['def_1'] = {
      id: 'def_1',
      typeId: 'archer',
      ownerCivId: 'civ_barbarians',
      pos: target,
      hp: 6,
      maxHp: 6,
      movesLeft: 1,
      isArmy: false,
      veteranTier: 0,
      winsCount: 0,
      fortified: true,
      cargoUnitIds: [],
    };

    // Find a seed where defender hits first
    for (let s = 1; s < 50; s++) {
      state.rngState = s;
      const res = applyCommand(state, { type: 'ATTACK_TILE', attackerId: 'horse_1', target });
      const ev = res.events.find((e) => e.type === 'COMBAT_RESOLVED');
      if (ev && ev.type === 'COMBAT_RESOLVED' && ev.withdrew) {
        expect(res.nextState.units['horse_1']?.hp).toBe(1);
        expect(res.nextState.units['horse_1']?.pos).toEqual(start);
        return;
      }
    }
    throw new Error('Expected cavalry withdrawal to trigger');
  });
});

it.each(['camp', 'city'] as const)('previews, damages and occupies a %s with no field unit', kind => {
  const s = established(2026);
  const bow = s.units.unit_rome_warrior_1!, infantry = s.units.unit_rome_warrior_2!;
  const target = {x:5,y:5}, tile = s.map.tiles[getTileIndex(5,5,s.map.width)]!;
  const city = Object.values(s.cities).find(c => c.ownerCivId !== bow.ownerCivId)!;
  const owner = kind === 'city' ? city.ownerCivId : 'civ_barbarians';
  if (kind === 'city') city.pos = target;
  s.diplomacy[pairKey(bow.ownerCivId, owner)] = {status:'war', met:true, contested:0, deals:[]};
  tile.terrain = 'plains';
  tile.hasBarbarianCamp = kind === 'camp';
  bow.typeId = 'archer';
  bow.pos = {x:3,y:5};
  infantry.typeId = 'tank';
  infantry.pos = {x:4,y:5};
  for (const u of [bow, infantry]) s.map.tiles[getTileIndex(u.pos.x,u.pos.y,s.map.width)]!.terrain = 'plains';
  s.units = {[bow.id]:bow, [infantry.id]:infantry};
  recomputeVisibility(s, bow.ownerCivId);
  const odds = previewCombat(s, infantry.id, target)!;
  // A capital's militia fights with the palace guard.
  const palace = POSITION_DEFENSE.capitalPercent / 100;
  expect(odds.defenderEffective).toBeCloseTo(kind === 'city' ? 2 * (1 + palace) : 2);
  expect(odds.defenderHp).toBe(kind === 'city' ? 4 : 3);
  expect(odds.winProbability).toBeLessThan(100);
  if (kind === 'city') {
    city.buildings.push('city_walls');
    expect(previewCombat(s, bow.id, target)?.defenderEffective).toBeCloseTo(2 * (1.5 + palace));
    expect(previewCombat(s, infantry.id, target)?.defenderEffective).toBeCloseTo(2 * (1 + palace)); // Tanks ignore walls, not the palace.
    tile.terrain = 'forest';
    expect(previewCombat(s, bow.id, target)?.defenderEffective).toBeCloseTo(2 * (1.7 + palace));
    expect(previewCombat(s, infantry.id, target)?.defenderEffective).toBeCloseTo(2 * (1.2 + palace));
    const guard = {...bow, id:'guard', pos:target, ownerCivId:owner, fortified:true};
    s.units.guard = guard;
    const capped = previewCombat(s, bow.id, target)!;
    // Terrain, Fortified and Garrison Archer cap at +50%, while the Palace and City Walls (+50%) stack on top.
    expect(capped.defenderEffective).toBeCloseTo(2 * (2 + palace));
    expect(capped.defenderModifiers).toEqual([
      {label:'Forest',value:0.2},
      {label:'Fortified',value:0.25},
      {label:'Garrison Archer',value:0.05},
      {label:'Palace',value:palace},
      {label:'City Walls',value:0.5},
    ]);
    s.rngState = 12;
    expect(applyCommand(s, {type:'ATTACK_TILE',attackerId:bow.id,target}).events[0]).toMatchObject({
      type:'RANGED_ATTACK_RESOLVED',terrain:capped.terrain,
    });
    tile.terrain = 'plains';
    guard.fortified = false;
    expect(previewCombat(s, infantry.id, target)?.defenderModifiers).toContainEqual({label:'Garrison Archer',value:0.1});
    delete s.units.guard;
    city.buildings.pop();
  }
  s.rngState = 7;
  expect(getReachableTiles(s,bow.id).get('5,5')?.shot).toBe(true);
  const fire = applyCommand(s,{type:'ATTACK_TILE',attackerId:bow.id,target});
  expect(fire.events[0]).toMatchObject({type:'RANGED_ATTACK_RESOLVED', siteOwnerId:owner, damage:2});
  expect(fire.nextState.units[bow.id]!.pos).toEqual(bow.pos);
  const saved = restoreGameState(JSON.parse(JSON.stringify(fire.nextState)));
  expect(previewCombat(saved,infantry.id,target)?.defenderHp).toBe(odds.defenderHp - 2);
  expect(tile.siteDefenseHp).toBeUndefined();
  const holding = structuredClone(saved);
  holding.activeCivIndex = holding.civs.findIndex(c => c.id === owner);
  const end = {type:'END_TURN', civId:owner} as const;
  expect(applyCommand(holding,end).events.some(e => e.type === 'SITE_DEFENSE_RECOVERED')).toBe(false);
  holding.units[infantry.id]!.pos = {x:2,y:5};
  expect(applyCommand(holding,end).events).toContainEqual({type:'SITE_DEFENSE_RECOVERED', target, hp:odds.defenderHp - 1});
  const attack = applyCommand(saved,{type:'ATTACK_TILE',attackerId:infantry.id,target});
  expect(attack.events[0]).toMatchObject({type:'COMBAT_RESOLVED',attackerWon:true,siteOwnerId:owner});
  expect(attack.nextState.units[infantry.id]!.pos).toEqual(target);
  if (kind === 'camp') expect(attack.nextState.map.tiles[getTileIndex(5,5,s.map.width)]!.hasBarbarianCamp).toBe(false);
  else expect(attack.nextState.cities[city.id]!.ownerCivId).toBe(infantry.ownerCivId);
});

it('prevents aircraft from capturing cities on air strikes', () => {
  const s = established(2026);
  const rome = s.civs[0]!;
  const rival = s.civs[1]!;
  const enemyCity = Object.values(s.cities).find(c => c.ownerCivId === rival.id)!;
  s.diplomacy[[rome.id, rival.id].sort().join('/')] = { status: 'war', met: true, contested: 0, deals: [] };
  const plane = s.units.unit_rome_warrior_1!;
  plane.typeId = 'aircraft';
  plane.pos = { x: (enemyCity.pos.x + 1) % s.map.width, y: enemyCity.pos.y };
  s.units = { [plane.id]: plane };
  s.map.tiles[getTileIndex(enemyCity.pos.x, enemyCity.pos.y, s.map.width)]!.siteDefenseHp = 1;
  recomputeVisibility(s, rome.id);
  const strike = applyCommand(s, { type: 'ATTACK_TILE', attackerId: plane.id, target: enemyCity.pos });
  expect(strike.nextState.cities[enemyCity.id]!.ownerCivId).toBe(rival.id);
  expect(strike.nextState.units[plane.id]!.pos).toEqual(plane.pos);
});

it('sends a raider out from camp and attacks an adjacent enemy through normal turn orders', () => {
  const s = established(2026);
  s.activeCivIndex = s.civs.findIndex(c => c.templateId === 'barbarians');
  const raider = s.units.unit_barb_1!, enemy = s.units.unit_rome_warrior_1!;
  s.units = {[raider.id]:raider};
  raider.pos = {x:6,y:6};
  for (const tile of s.map.tiles) {
    tile.terrain = 'plains';
    tile.hasBarbarianCamp = tile.x === 6 && tile.y === 6;
  }
  recomputeVisibility(s,raider.ownerCivId);
  const patrol = runAiTurn(s);
  expect(patrol.events).toContainEqual(expect.objectContaining({type:'UNIT_MOVED',unitId:raider.id}));
  expect(patrol.nextState.units[raider.id]!.pos).not.toEqual(raider.pos);
  expect(runAiTurn(s)).toEqual(patrol);
  enemy.pos = {x:7,y:6};
  s.units[enemy.id] = enemy;
  expect(runAiTurn(s).events).toContainEqual(expect.objectContaining({type:'COMBAT_RESOLVED',attackerId:raider.id,defenderId:enemy.id}));
});
