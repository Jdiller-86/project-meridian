import { describe, expect, it } from 'vitest';
import { BALANCE, BUILDINGS_BY_ID, SITE_DEFENSES } from '@meridian/content';
import {
  applyCommand,
  assessPeace,
  assessTribute,
  checkVictory,
  computeEffectiveStrength,
  createInitialGameState,
  declarationMotive,
  ensureCapital,
  pairKey,
  relation,
  relationshipFactors,
  resolveCombat,
  restoreGameState,
  runAiTurn,
  siteDefense,
  temperament,
  freshlyInvaded,
  warDesire,
  wearyWars,
  type GameState,
} from '../src/index.js';
import { established, stagesEarned } from './established.js';
import { createUnit } from '../src/systems/units.js';
import { stirBarbarians } from '../src/systems/barbarians.js';

function court(seed = 2026) {
  const state = established(seed, 36, 36, 4);
  const [human, rival, third] = state.civs as [GameState['civs'][number], GameState['civs'][number], GameState['civs'][number]];
  for (const a of [human, rival, third]) for (const b of [human, rival, third])
    if (a !== b) state.diplomacy[pairKey(a.id, b.id)] ??= { status: 'peace', met: true, contested: 0, deals: [] };
  state.activeCivIndex = 0;
  return { state, human, rival, third };
}
function arm(state: GameState, civId: string, count: number, typeId = 'swordsman') {
  const civ = state.civs.find(c => c.id === civId)!;
  const home = Object.values(state.cities).find(c => c.ownerCivId === civId)!;
  for (let i = 0; i < count; i++) {
    const id = 'test_' + civId + '_' + typeId + '_' + i;
    state.units[id] = createUnit(id, civ, typeId, home.pos);
  }
}

describe('peace is negotiated, not granted', () => {
  it('refuses to talk at first, then names a price while winning and signs when paid', () => {
    const { state, human, rival } = court();
    const declared = applyCommand(state, { type: 'DECLARE_WAR', civId: human.id, targetCivId: rival.id }).nextState;
    const pair = relation(declared, human.id, rival.id);
    expect(pair.aggressor).toBe(human.id);
    // Too soon after the declaration.
    const early = applyCommand(declared, { type: 'OFFER_PEACE', civId: human.id, targetCivId: rival.id });
    expect(early.events[0]).toMatchObject({ type: 'COMMAND_REJECTED' });
    expect(early.events[0]!.type === 'COMMAND_REJECTED' && early.events[0]!.reason).toContain('so soon');
    // The rival wins battles and fields a far larger army.
    declared.turn += BALANCE.peace.minimumWarTurns + 1;
    pair.warScore = { [rival.id]: 6 };
    arm(declared, rival.id, 8);
    const terms = assessPeace(declared, rival.id, human.id);
    expect(terms.accept).toBe(false);
    expect(terms.price).toBeGreaterThan(0);
    expect(applyCommand(declared, { type: 'OFFER_PEACE', civId: human.id, targetCivId: rival.id }).events[0]?.type)
      .toBe('COMMAND_REJECTED');
    declared.civs[0]!.gold = terms.price + 10;
    const paid = applyCommand(declared, { type: 'OFFER_PEACE', civId: human.id, targetCivId: rival.id, gold: terms.price });
    expect(paid.events[0]?.type).toBe('DIPLOMACY_CHANGED');
    expect(relation(paid.nextState, human.id, rival.id).status).toBe('peace');
    expect(paid.nextState.civs[0]!.gold).toBe(10);
  });

  it('accepts peace freely when the war is going badly for it', () => {
    const { state, human, rival } = court();
    state.diplomacy[pairKey(human.id, rival.id)] = { status: 'war', met: true, contested: 0, deals: [],
      pastWarTurn: state.turn, aggressor: rival.id, warScore: { [human.id]: 12 } };
    arm(state, human.id, 8);
    expect(assessPeace(state, rival.id, human.id).accept).toBe(true);
    expect(applyCommand(state, { type: 'OFFER_PEACE', civId: human.id, targetCivId: rival.id }).events[0]?.type)
      .toBe('DIPLOMACY_CHANGED');
  });
});

describe('alliances are defensive pacts', () => {
  it('brings the victim’s allies into a war and remembers who honoured the pact', () => {
    const { state, human, rival, third } = court();
    state.diplomacy[pairKey(rival.id, third.id)]!.status = 'alliance';
    const { nextState, events } = applyCommand(state, { type: 'DECLARE_WAR', civId: human.id, targetCivId: rival.id });
    expect(events).toContainEqual({ type: 'ALLY_JOINED_WAR', civId: third.id, targetCivId: human.id, allyOfCivId: rival.id });
    expect(relation(nextState, third.id, human.id).status).toBe('war');
    expect(relation(nextState, third.id, human.id).aggressor).toBe(human.id);
    expect(relationshipFactors(nextState, rival.id, third.id)['Past Dealings']).toBe(BALANCE.memory.pactHonoredBonus);
  });

  it('treats a declaration of war on an ally as betrayal', () => {
    const { state, human, rival } = court();
    state.diplomacy[pairKey(human.id, rival.id)]!.status = 'alliance';
    const { nextState } = applyCommand(state, { type: 'DECLARE_WAR', civId: human.id, targetCivId: rival.id });
    expect(relationshipFactors(nextState, rival.id, human.id)['Past Dealings']).toBe(-BALANCE.memory.betrayalPenalty);
    expect(relationshipFactors(nextState, rival.id, human.id)['Declared War on Us']).toBeLessThan(0);
  });

  it('lets a court dissolve an alliance it no longer values', () => {
    const { state, human, rival } = court();
    state.diplomacy[pairKey(human.id, rival.id)]!.status = 'alliance';
    const { nextState } = applyCommand(state, { type: 'CANCEL_ALLIANCE', civId: human.id, targetCivId: rival.id });
    expect(relation(nextState, human.id, rival.id).status).toBe('peace');
  });
});

describe('war weariness falls on the aggressor', () => {
  it('spares a defender until the grace period runs out', () => {
    const { state, human, rival } = court();
    state.diplomacy[pairKey(human.id, rival.id)] = { status: 'war', met: true, contested: 0, deals: [],
      pastWarTurn: state.turn, aggressor: rival.id };
    expect(wearyWars(state, human.id)).toBe(0);
    expect(wearyWars(state, rival.id)).toBe(1);
    state.turn += BALANCE.warWeariness.defenderGraceTurns;
    expect(wearyWars(state, human.id)).toBe(1);
  });
});

describe('tribute', () => {
  it('is paid to a far stronger court, refused otherwise, and both answers are remembered', () => {
    const { state, human, rival } = court();
    rival.gold = 200;
    expect(assessTribute(state, human.id, rival.id, 40).accept).toBe(false);
    const refused = applyCommand(state, { type: 'DEMAND_TRIBUTE', civId: human.id, targetCivId: rival.id, gold: 40 });
    expect(refused.events).toContainEqual({ type: 'TRIBUTE_RESOLVED', civId: human.id, targetCivId: rival.id, gold: 0, paid: false });
    expect(relationshipFactors(refused.nextState, human.id, rival.id)['Past Dealings']).toBe(-BALANCE.memory.tributeRefusedPenalty);
    // Cooldown: the same court cannot demand again at once.
    expect(applyCommand(refused.nextState, { type: 'DEMAND_TRIBUTE', civId: human.id, targetCivId: rival.id, gold: 40 }).events[0]?.type)
      .toBe('COMMAND_REJECTED');
    arm(state, human.id, 10);
    // A court only fears an army it has seen.
    expect(assessTribute(state, human.id, rival.id, 40).accept).toBe(false);
    rival.visibleBitset.fill(-1);
    expect(assessTribute(state, human.id, rival.id, 40).accept).toBe(true);
    const paid = applyCommand(state, { type: 'DEMAND_TRIBUTE', civId: human.id, targetCivId: rival.id, gold: 40 });
    expect(paid.nextState.civs.find(c => c.id === rival.id)!.gold).toBe(160);
    expect(relationshipFactors(paid.nextState, rival.id, human.id)['Past Dealings']).toBeLessThan(0);
  });

  it('reaches a human as a proposal the player answers', () => {
    const { state, human, rival } = court();
    human.gold = 100;
    state.activeCivIndex = 1;
    const proposed = applyCommand(state, { type: 'PROPOSE_DIPLOMACY', civId: rival.id, recipientCivId: human.id, kind: 'tribute', motive:'tribute-leverage',
      terms: { offer: { gold: 0, resources: [] }, request: { gold: 30, resources: [] } } });
    const offer = proposed.nextState.pendingOffers![0]!;
    expect(restoreGameState(proposed.nextState).pendingOffers![0]!.motive).toBe('tribute-leverage');
    proposed.nextState.activeCivIndex = 0;
    const answered = applyCommand(proposed.nextState, { type: 'RESPOND_DIPLOMACY_OFFER', civId: human.id, offerId: offer.id, accept: true });
    expect(answered.events[0]).toMatchObject({ type: 'TRIBUTE_RESOLVED', paid: true, gold: 30 });
    expect(answered.nextState.civs[0]!.gold).toBe(70);
  });
});

describe('treasury, food and production', () => {
  it('sells the most expensive building when upkeep empties the treasury', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    city.buildings = ['granary', 'research_lab', 'temple'];
    human.gold = 0;
    stagesEarned(human);
    const { nextState, events } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    const sold = events.find(e => e.type === 'BUILDING_SOLD');
    expect(sold).toMatchObject({ cityId: city.id, buildingId: 'research_lab' });
    expect(BUILDINGS_BY_ID.research_lab!.maintenance).toBeGreaterThan(BUILDINGS_BY_ID.granary!.maintenance);
    expect(nextState.cities[city.id]!.buildings).toEqual(['granary', 'temple']);
    expect(nextState.civs[0]!.gold).toBe(0);
  });

  it('shrinks a starving city', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    city.population = 12;
    city.foodProgress = 0;
    // A single bad turn draws on the store; a sustained famine costs a citizen.
    const first = applyCommand(state, { type: 'END_TURN', civId: human.id });
    expect(first.events.some(e => e.type === 'CITY_STARVED')).toBe(false);
    city.starvingTurns = BALANCE.economy.starvationGraceTurns - 1;
    const { nextState, events } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    expect(events).toContainEqual({ type: 'CITY_STARVED', cityId: city.id, population: 11 });
    expect(nextState.cities[city.id]!.population).toBe(11);
  });

  it('banks science when no discovery is chosen', () => {
    const { state, human } = court();
    human.activeTechId = null;
    const before = human.techProgress;
    const after = applyCommand(state, { type: 'END_TURN', civId: human.id }).nextState.civs[0]!.techProgress;
    expect(after).toBeGreaterThan(before);
  });

  it('keeps a lost wonder’s production and says so', () => {
    const { state, human, rival } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    const theirs = Object.values(state.cities).find(c => c.ownerCivId === rival.id)!;
    human.unlockedTechs.push('mysticism', 'philosophy', 'masonry', 'pottery');
    city.productionQueue = [{ kind: 'wonder', id: 'united_nations' }, { kind: 'unit', id: 'warrior' }];
    city.productionProgress = 120;
    theirs.wonders = ['united_nations'];
    const { nextState, events } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    expect(events).toContainEqual({ type: 'WONDER_LOST', cityId: city.id, wonderId: 'united_nations', progress: 120 });
    expect(events).toContainEqual(expect.objectContaining({ type: 'PRODUCTION_COMPLETED', cityId: city.id, id: 'warrior' }));
    expect(nextState.cities[city.id]!.productionProgress).toBeGreaterThan(0);
  });

  it('builds a queued unit made obsolete by research as its replacement', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    human.unlockedTechs.push('bronze_working', 'iron_working');
    human.resources = { iron: 1 };
    city.productionQueue = [{ kind: 'unit', id: 'warrior' }];
    const { nextState } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    const next = nextState.cities[city.id]!;
    expect(next.productionQueue[0]?.id ?? next.lastCompletedProduction?.id).not.toBe('warrior');
  });

  it('pauses, rather than cancels, an order whose strategic resource is lost', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    human.unlockedTechs.push('bronze_working', 'iron_working');
    human.resources = {};
    for (const t of state.map.tiles) if (t.resource === 'iron') t.resource = null;
    city.productionQueue = [{ kind: 'unit', id: 'swordsman' }];
    city.productionProgress = 5;
    const { nextState, events } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    expect(events.some(e => e.type === 'QUEUE_ITEM_DROPPED')).toBe(false);
    expect(nextState.cities[city.id]!.productionQueue[0]?.id).toBe('swordsman');
    expect(nextState.cities[city.id]!.productionProgress).toBeGreaterThan(5);
  });

  it('rests a city program between performances', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    city.buildings = ['temple'];
    city.productionQueue = [{ kind: 'project', id: 'arts_festival' }];
    city.productionProgress = 30;
    const { nextState } = applyCommand(state, { type: 'END_TURN', civId: human.id });
    expect(nextState.cities[city.id]!.programReadyTurn?.arts_festival).toBe(state.turn + BUILDINGS_BY_ID.arts_festival!.program!.cooldownTurns);
  });
});

describe('the palace and the battlefield', () => {
  it('moves the capital when it falls and restores the original when retaken', () => {
    const { state, human } = court();
    const capital = state.cities['city_' + human.templateId + '_1']!;
    const colony = { ...structuredClone(capital), id: 'city_' + human.templateId + '_9', isCapital: false, population: 3,
      pos: { x: (capital.pos.x + 6) % state.map.width, y: capital.pos.y } };
    state.cities[colony.id] = colony;
    capital.ownerCivId = state.civs[1]!.id;
    expect(ensureCapital(state, human.id)).toEqual([{ type: 'CAPITAL_MOVED', civId: human.id, cityId: colony.id }]);
    expect(colony.isCapital).toBe(true);
    capital.ownerCivId = human.id;
    ensureCapital(state, human.id);
    expect(capital.isCapital).toBe(true);
    expect(colony.isCapital).toBe(false);
  });

  it('scales city militia by era and reads promotions and armies from balance data', () => {
    const { state, human } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    const tile = state.map.tiles[city.pos.y * state.map.width + city.pos.x]!;
    human.era = 3;
    expect(siteDefense(state, tile)!.base.strength).toBe(SITE_DEFENSES.city.strengthByEra![2]);
    human.era = 1; // Keep Rome's Medieval army bonus out of the arithmetic.
    const unit = createUnit('probe', human, 'warrior', { x: 0, y: 0 }, true);
    const plain = state.map.tiles.find(t => t.terrain === 'grassland')!;
    expect(computeEffectiveStrength(state, unit, true, plain).strength).toBeCloseTo(BALANCE.combat.armyMultiplier);
    unit.veteranTier = 2;
    expect(computeEffectiveStrength(state, unit, true, plain).strength).toBeCloseTo(BALANCE.combat.armyMultiplier * (1 + BALANCE.combat.eliteBonus));
  });

  it('lets barbarians sack a town without holding it, and scores kills in a war', () => {
    const { state, human, rival } = court();
    const city = Object.values(state.cities).find(c => c.ownerCivId === human.id)!;
    for (const u of Object.values(state.units)) if (u.pos.x === city.pos.x && u.pos.y === city.pos.y) delete state.units[u.id];
    const barbarians = state.civs.find(c => c.templateId === 'barbarians')!;
    const raider = createUnit('raider', barbarians, 'swordsman', { x: (city.pos.x + 1) % state.map.width, y: city.pos.y });
    raider.veteranTier = 2;
    state.units.raider = raider;
    state.map.tiles[city.pos.y * state.map.width + city.pos.x]!.siteDefenseHp = 0;
    city.population = 3;
    resolveCombat(state, 'raider', city.pos);
    expect(city.ownerCivId).toBe(human.id);
    expect(city.population).toBe(2);
    expect(state.units.raider!.pos).not.toEqual(city.pos);
    void rival;
  });
});

describe('a conqueror near domination', () => {
  it('will not sell a war against another capital holder for gold', () => {
    const { state, human, rival, third } = court();
    state.turn = 80;
    arm(state, human.id, 16);
    Object.assign(state.diplomacy[pairKey(human.id, rival.id)]!, { status: 'war', aggressor: human.id, pastWarTurn: state.turn - 10, warScore: { [human.id]: 6 } });
    const before = assessPeace(state, human.id, rival.id);
    expect(before.accept).toBe(false);
    expect(before.price).toBeGreaterThan(0);
    state.cities['city_' + third.templateId + '_1']!.ownerCivId = human.id;
    const holdout = assessPeace(state, human.id, rival.id);
    expect(holdout).toMatchObject({ accept: false, price: 0 });
    expect(holdout.reason).toContain('will not trade its conquest');
  });
});

describe('the space race has counterplay', () => {
  function grounded() {
    const { state, human, rival } = court();
    const capital = state.cities['city_' + rival.templateId + '_1']!;
    rival.spaceshipModules = ['fuel', 'propulsion', 'habitat', 'life_support'];
    rival.arrivalTurn = state.turn + 3;
    state.diplomacy[pairKey(human.id, rival.id)]!.status = 'war';
    for (const u of Object.values(state.units)) if (u.pos.x === capital.pos.x && u.pos.y === capital.pos.y) delete state.units[u.id];
    state.map.tiles[capital.pos.y * state.map.width + capital.pos.x]!.siteDefenseHp = 0;
    state.units.legion = createUnit('legion', human, 'swordsman', { x: (capital.pos.x + 1) % state.map.width, y: capital.pos.y });
    const events = resolveCombat(state, 'legion', capital.pos);
    return { state, human, rival, capital, events };
  }

  it('keeps a ship in orbit while an enemy holds the original capital', () => {
    const { state, human, rival, capital, events } = grounded();
    expect(capital.ownerCivId).toBe(human.id);
    expect(events).toContainEqual({ type: 'SPACESHIP_GROUNDED', civId: rival.id, byCivId: human.id });
    expect(rival.arrivalTurn).toBe(state.turn + 3);
    expect(rival.spaceshipModules).toHaveLength(4);
    state.turn = rival.arrivalTurn!;
    expect(checkVictory(state, rival)).toEqual([]);
  });

  it('lands the ship once its owner retakes the capital after arrival', () => {
    const { state, rival, capital } = grounded();
    state.turn = rival.arrivalTurn! + 2;
    capital.ownerCivId = rival.id;
    expect(checkVictory(state, rival)).toContainEqual({ type: 'VICTORY', civId: rival.id, victoryType: 'tech' });
  });
});

describe('the AI war planner', () => {
  it('wants war with a weak, near, resented neighbour and not during friendship', () => {
    const { state, human, rival } = court();
    arm(state, rival.id, 10);
    rival.visibleBitset.fill(-1); // Both the weak garrison and its reinforcements are observed.
    state.turn = 60;
    const keen = warDesire(state, rival, human);
    expect(keen.factors['Military balance']).toBeGreaterThan(0);
    arm(state, human.id, 20, 'pikeman');
    expect(warDesire(state, rival, human).score).toBeLessThan(keen.score);
    state.diplomacy[pairKey(human.id, rival.id)]!.friendshipUntil = state.turn + 5;
    expect(warDesire(state, rival, human).score).toBe(-Infinity);
  });

  it('holds back from a court another invader attacked in the last few turns', () => {
    const { state, human, rival, third } = court();
    state.turn = 80;
    const war = state.diplomacy[pairKey(human.id, third.id)]!;
    Object.assign(war, { status: 'war', aggressor: third.id, pastWarTurn: state.turn - 1 });
    const fresh = warDesire(state, rival, human);
    expect(fresh.factors['Target distracted']).toBe(-6);
    expect(freshlyInvaded(state, rival.id, human.id)).toBe(true);
    expect(freshlyInvaded(state, third.id, human.id)).toBe(false);
    state.turn = war.pastWarTurn! + BALANCE.peace.pileOnTurns;
    expect(freshlyInvaded(state, rival.id, human.id)).toBe(false);
    expect(warDesire(state, rival, human).factors['Target distracted']).toBe(1.5);
    expect(warDesire(state, rival, human).score).toBeGreaterThan(fresh.score);
  });

  it('prices defenses and resources only when scouted and revealed', () => {
    const {state, human, rival} = court();
    state.turn = 100;
    rival.visibleBitset.fill(0);
    rival.exploredBitset.fill(0);
    const host = state.cities.city_rome_1!;
    const deposit = state.map.tiles[host.pos.y * state.map.width + host.pos.x]!;
    const baseline = warDesire(state, rival, human);
    arm(state, human.id, 20, 'pikeman');
    host.buildings.push('city_walls');
    host.wonders = ['apollo_program'];
    deposit.ownerCivId = human.id;
    deposit.resource = 'oil';
    expect(warDesire(state, rival, human)).toEqual(baseline);
    rival.visibleBitset.fill(-1);
    const scouted = warDesire(state, rival, human);
    expect(scouted.factors['Military balance']).toBeLessThan(baseline.factors['Military balance']!);
    rival.unlockedTechs.push('combustion');
    expect(warDesire(state, rival, human).factors.Spoils).toBeGreaterThan(scouted.factors.Spoils!);
  });

  it('recognizes its own buildup against a charted city behind the fog', () => {
    const { state, human, rival } = court();
    rival.exploredBitset.fill(-1);
    rival.visibleBitset.fill(0);
    state.cities.city_rome_1!.seenBy = [rival.id];
    arm(state, rival.id, 4, 'warrior');
    const before = warDesire(state, rival, human);
    arm(state, rival.id, 12, 'warrior');
    expect(warDesire(state, rival, human).powerRatio).toBeGreaterThan(before.powerRatio!);
  });
  it('warns a near-winner instead of piling on when someone else just invaded it', () => {
    const { state, human, rival, third } = court();
    state.turn = 80;
    human.culturalMilestones = BALANCE.culture.milestoneTarget - 3;
    arm(state, rival.id, 16);
    rival.visibleBitset.fill(-1);
    state.diplomacy[pairKey(human.id, rival.id)]!.memories = { [rival.id]: [{ kind: 'refused_tribute', change: -10, until: state.turn + 20 }] };
    // The rival's envoy reads the milestone count that makes the player a threat.
    state.diplomacy[pairKey(human.id, rival.id)]!.delegations = [rival.id];
    Object.assign(state.diplomacy[pairKey(human.id, third.id)]!, { status: 'war', aggressor: third.id, pastWarTurn: state.turn - 1 });
    const desire = warDesire(state, rival, human);
    expect(desire.score - desire.factors['Target distracted']!).toBeGreaterThanOrEqual(desire.threshold);
    state.activeCivIndex = state.civs.indexOf(rival);
    const actions = runAiTurn(state).events.filter(e => e.type === 'DIPLOMACY_CHANGED' && e.civId === rival.id && e.targetCivId === human.id);
    expect(actions).toContainEqual(expect.objectContaining({ action: 'DENOUNCE' }));
    expect(actions).not.toContainEqual(expect.objectContaining({ action: 'DECLARE_WAR' }));
  });
  it('reports a real motive when an ally pulls ahead and leaves player decisions unattributed', () => {
    const {state, human, rival} = court();
    state.diplomacy[pairKey(human.id, rival.id)]!.status = 'alliance';
    human.culturalMilestones = BALANCE.culture.milestoneTarget;
    state.activeCivIndex = 1;
    expect(runAiTurn(state).events).toContainEqual(expect.objectContaining({
      type:'DIPLOMACY_CHANGED', action:'CANCEL_ALLIANCE', civId:rival.id, targetCivId:human.id, motive:'victory-threat',
    }));
    state.sharedSeats = 2;
    const shared = applyCommand(state, {type:'CANCEL_ALLIANCE', civId:rival.id, targetCivId:human.id, motive:'victory-threat'});
    expect(shared.events[0]).toMatchObject({type:'DIPLOMACY_CHANGED'});
    expect(shared.events[0]).not.toHaveProperty('motive');
    expect(declarationMotive({score:12, threshold:10, factors:{'Lost cities':6, 'Military balance':2}})).toBe('lost-cities');
    expect(declarationMotive({score:-Infinity, threshold:Infinity, factors:{}})).toBeUndefined();
  });

  it('remembers cities it lost', () => {
    const { state, human, rival } = court();
    state.turn = 60;
    const before = warDesire(state, rival, human).score;
    const taken = Object.values(state.cities).find(c => c.ownerCivId === rival.id)!;
    const lost = { ...structuredClone(taken), id: 'city_' + rival.templateId + '_77', ownerCivId: human.id, isCapital: false };
    state.cities[lost.id] = lost;
    expect(warDesire(state, rival, human).factors['Lost cities']).toBe(3);
    expect(warDesire(state, rival, human).score).toBeGreaterThan(before);
  });

  it('gives each leader a per-match temperament that replays identically', () => {
    const a = createInitialGameState(11, 36, 36, 4), b = createInitialGameState(12, 36, 36, 4);
    const civ = a.civs[1]!;
    expect(temperament(a, civ)).toEqual(temperament(structuredClone(a), civ));
    expect(temperament(a, civ)).not.toEqual(temperament(b, civ));
  });
});

describe('barbarians keep coming', () => {
  it('raise new camps in unwatched wilderness on schedule, and stop in the industrial age', () => {
    const state = createInitialGameState(31, 44, 28, 4, 'rome', 'Prince');
    const barbarians = state.civs.find(c => c.templateId === 'barbarians')!;
    for (const t of state.map.tiles) t.hasBarbarianCamp = false;
    state.turn = BALANCE.barbarians.spawnInterval * Math.ceil(BALANCE.barbarians.spawnFromTurn / BALANCE.barbarians.spawnInterval);
    const events = stirBarbarians(state, barbarians);
    const camp = events.find(e => e.type === 'BARBARIANS_APPEARED');
    expect(camp).toBeTruthy();
    const index = camp!.type === 'BARBARIANS_APPEARED' ? camp!.pos.y * state.map.width + camp!.pos.x : -1;
    expect(state.map.tiles[index]).toMatchObject({ hasBarbarianCamp: true, ownerCivId: null, campSpawnTurn: state.turn });
    for (const civ of state.civs.filter(c => c.templateId !== 'barbarians'))
      expect(((civ.visibleBitset[index >> 5] ?? 0) >>> (index & 31)) & 1).toBe(0);
    expect(Object.values(state.units).some(u => u.ownerCivId === barbarians.id && u.pos.x === camp!.pos.x && u.pos.y === camp!.pos.y)).toBe(true);
    for (const civ of state.civs) civ.era = 4;
    expect(stirBarbarians(state, barbarians)).toEqual([]);
  });
});

describe('tribute & defensive pact edge cases', () => {
  it('rejects malformed or negative-gold tribute offers on restore and resolves expired tribute as refused', () => {
    const state = established(55);
    const [human, rival] = state.civs;
    state.diplomacy[pairKey(human!.id, rival!.id)] = { met: true, contested: 0, deals: [], status: 'peace' };
    const missingTerms = structuredClone(state);
    missingTerms.pendingOffers = [
      { id: 'offer_bad_1', fromCivId: rival!.id, toCivId: human!.id, kind: 'tribute', expiresTurn: 5 },
    ];
    expect(() => restoreGameState(missingTerms)).toThrow(/pendingOffers/);

    const negativeGold = structuredClone(state);
    negativeGold.pendingOffers = [
      {
        id: 'offer_bad_2',
        fromCivId: rival!.id,
        toCivId: human!.id,
        kind: 'tribute',
        terms: { offer: { gold: 0, resources: [] }, request: { gold: -50, resources: [] } },
        expiresTurn: 5,
      },
    ];
    expect(() => restoreGameState(negativeGold)).toThrow(/pendingOffers/);

    // Expiring a valid tribute demand without answering settles it as refused rather than silently dropping it.
    state.pendingOffers = [
      {
        id: 'offer_exp',
        fromCivId: rival!.id,
        toCivId: human!.id,
        kind: 'tribute',
        terms: { offer: { gold: 0, resources: [] }, request: { gold: 25, resources: [] } },
        expiresTurn: state.turn - 1,
      },
    ];
    const ended = applyCommand(state, { type: 'END_TURN', civId: human!.id });
    expect(ended.nextState.pendingOffers).toEqual([]);
    expect(ended.events).toContainEqual(
      expect.objectContaining({ type: 'TRIBUTE_RESOLVED', civId: rival!.id, targetCivId: human!.id, paid: false }),
    );
  });
});
