import { expect, it } from 'vitest';
import { ESPIONAGE as rules } from '@meridian/content';
import { applyCommand, computeCityYields, getTileIndex, pairKey, relation, relationshipFactors, restoreGameState, runAiTurn,
  setBit, spyPreview, type SpyMission } from '../src/index.js';
import { established } from './established.js';

function court() {
  const state = established(2026);
  const actor = state.civs[0]!, rival = state.civs[1]!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === rival.id)!;
  state.diplomacy[pairKey(actor.id, rival.id)] = { met: true, contested: 0, deals: [], status: 'peace' };
  actor.unlockedTechs = ['alphabet','writing']; actor.gold = 50; rival.gold = 200;
  setBit(actor.exploredBitset, getTileIndex(city.pos.x, city.pos.y, state.map.width));
  city.seenBy = [actor.id, rival.id];
  state.rngState = 1; // first draw 0.627, between normal and Courthouse odds
  const order = (mission: SpyMission) => ({ type: 'SPY_MISSION' as const, civId: actor.id, rivalId: rival.id, cityId: city.id, mission });
  return { state, actor, rival, city, order };
}

it('transfers exactly the quoted payroll, charges the fee and replays the same result', () => {
  const { state, actor, rival, city, order } = court();
  const before = structuredClone(state);
  // The take is the city's own income over several turns, never a share of the treasury.
  const quoted = spyPreview(state, order('payroll')).amount;
  expect(quoted).toBe(Math.min(rules.payrollCap, Math.max(0, computeCityYields(state, city).gold) * rules.payrollTurns));
  expect(quoted).toBeGreaterThan(0);
  rival.gold = 100_000;
  expect(spyPreview(state, order('payroll')).amount).toBe(quoted);
  rival.gold = 200;
  const result = applyCommand(state, order('payroll'));
  expect(result.events[0]).toMatchObject({ type: 'SPY_RESOLVED', success: true, amount: quoted });
  expect(result.nextState.civs[0]!.gold).toBe(actor.gold + quoted - rules.fee);
  expect(result.nextState.civs[1]!.gold).toBe(rival.gold - quoted);
  expect(result.nextState.cities[city.id]!.spyAlertUntil).toBe(state.turn + rules.alertTurns);
  expect(state).toEqual(before);
  expect(applyCommand(before, order('payroll'))).toEqual(result);
  const saved = restoreGameState(JSON.parse(JSON.stringify(result.nextState)));
  expect(applyCommand(saved, order('payroll')).events[0]?.type).toBe('COMMAND_REJECTED');
  saved.turn += rules.recoveryTurns;
  expect(spyPreview(saved, order('payroll')).reason).toBe('');
});

it('exposes a caught agent to the defending court, with a temporary one-way grievance', () => {
  const { state, actor, rival, city, order } = court();
  city.buildings.push(rules.defenseBuilding);
  expect(spyPreview(state, order('payroll')).odds).toBe(50);
  const { nextState, events } = applyCommand(state, order('payroll'));
  expect(events[0]).toMatchObject({ success: false, amount: 0 });
  expect(nextState.civs[0]!.gold).toBe(actor.gold - rules.fee);
  expect(nextState.civs[1]!.gold).toBe(rival.gold);
  expect(relation(nextState, actor.id, rival.id).status).toBe('peace');
  expect(relationshipFactors(nextState, rival.id, actor.id)['Captured Spy']).toBe(-rules.grievance);
  expect(relationshipFactors(nextState, actor.id, rival.id)['Captured Spy']).toBe(0);
  expect(relation(state, actor.id, rival.id).caughtSpiesUntil).toBeUndefined();
  nextState.turn += rules.grievanceTurns;
  expect(relationshipFactors(nextState, rival.id, actor.id)['Captured Spy']).toBe(0);
});

it('copies only relevant research and damages only ordinary work already invested', () => {
  const { state, actor, rival, city, order } = court();
  actor.activeTechId = 'code_of_laws';
  expect(spyPreview(state, order('research')).reason).toContain('archives');
  rival.unlockedTechs.push(actor.activeTechId);
  expect(applyCommand(state, order('research')).nextState.civs[0]!.techProgress).toBe(actor.techProgress + rules.scienceCap);
  city.productionQueue = [{ kind: 'building', id: 'library' }]; city.productionProgress = 3;
  const result = applyCommand(state, order('sabotage'));
  expect(result.events[0]).toMatchObject({ success: true, amount: 3 });
  expect(result.nextState.cities[city.id]!.productionProgress).toBe(0);
  for (const id of ['world_bank','apollo_program','ss_engine']) {
    city.productionQueue = [{ kind: 'building', id }];
    expect(applyCommand(state, order('sabotage')).events[0]?.type).toBe('COMMAND_REJECTED');
  }
});

it('rejects hidden cities, changed ownership, pacts, wrong turns, alert cities and unfunded orders without rolling', () => {
  for (const condition of ['hidden','owner','friend','ally','turn','alert','funds','writing','contact']) {
    const { state, actor, rival, city, order } = court();
    const pair = relation(state, actor.id, rival.id);
    if (condition === 'hidden') { actor.visibleBitset.fill(0); city.seenBy = [rival.id]; }
    if (condition === 'owner') city.ownerCivId = actor.id;
    if (condition === 'friend') pair.friendshipUntil = state.turn + 5;
    if (condition === 'ally') pair.status = 'alliance';
    if (condition === 'turn') state.activeCivIndex = 1;
    if (condition === 'alert') city.spyAlertUntil = state.turn + 2;
    if (condition === 'funds') actor.gold = rules.fee - 1;
    if (condition === 'writing') actor.unlockedTechs = [];
    if (condition === 'contact') pair.met = false;
    const result = applyCommand(state, order('payroll'));
    expect(result.events[0]?.type, condition).toBe('COMMAND_REJECTED');
    expect(result.nextState).toEqual(state);
  }
});

it('allows an AI court to retaliate through the same paid order', () => {
  const { state, actor, rival, city } = court();
  // A city with real takings is worth the fee.
  for (const c of Object.values(state.cities)) if (c.ownerCivId === rival.id && c !== city) delete state.cities[c.id];
  city.buildings = ['market', 'bank'];
  city.population = 6;
  relation(state, actor.id, rival.id).caughtSpiesUntil = { [rival.id]: state.turn + 8 };
  expect(runAiTurn(state).events).toContainEqual(expect.objectContaining({ type: 'SPY_RESOLVED', civId: actor.id, rivalId: rival.id }));
});
