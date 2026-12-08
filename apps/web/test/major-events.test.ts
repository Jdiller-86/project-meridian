import { expect, it } from 'vitest';
import { BALANCE } from '@meridian/content';
import { createInitialGameState, getTileIndex, pairKey, seatPerspective, setBit, type SimEvent } from '@meridian/sim-core';
import { majorEvents } from '../src/ui/majorEvents.js';

import { campaignEvents, campaignTurningPoints, restoreHistory } from '../src/ui/eventHistory.js';

it('links the latest observed treaty, resumption and deadline in turn order', () => {
  const {state,human,rival} = campaign();
  const entries = restoreHistory([
    {turn:4,title:'Trade agreement signed',body:'An earlier bargain.',civIds:[human.id,rival.id]},
    {turn:8,title:'Peace with Egypt',body:'Hostilities have ended.',civIds:[human.id,rival.id]},
    {turn:9,title:'Rome resumed Swordsman',body:'Iron is available again. The existing order can continue.',civIds:[human.id]},
    {turn:10,title:'Thebes resumed Swordsman',body:'Iron is available again. The existing order can continue.',civIds:[rival.id]},
    {turn:20,title:'A distant civilization began the World Bank',body:'The bank is due to open on turn 24.',civIds:[]},
  ],state);
  expect(campaignTurningPoints(entries,human.id)).toEqual([entries[1],entries[2],entries[4]]);
  expect(campaignTurningPoints([],human.id)).toEqual([]);
});

it('quietly records routine progress and preserves the path only for significant goals earned by this seat', () => {
  const {before,state,human,rival} = campaign();
  const batch: SimEvent[] = [
    {type:'GREAT_PERSON',civId:human.id},
    {type:'VICTORY_STAGES_EARNED',civId:human.id,stageIds:['first_milestone','charter_bank','first_route']},
    {type:'VICTORY_STAGES_EARNED',civId:rival.id,stageIds:['rival_capital']},
  ];
  const {notices,records} = campaignEvents(before,state,batch);
  expect(notices).toEqual([]);
  expect(records.every(row=>row.passiveRecap)).toBe(true);
  expect(records.filter(row=>row.victoryPath)).toMatchObject([{victoryPath:'economic',victoryStage:true,body:'Charter the World Bank',civIds:[human.id]}]);
  expect(records.find(row=>row.body === 'Open a trade route')?.victoryPath).toBeUndefined();
  expect(records.some(row=>row.body === 'Earn a cultural milestone')).toBe(false);
  expect(restoreHistory(records,state)).toEqual(records);
  const seat = state.civs.findIndex(c=>c.id === rival.id);
  expect(campaignEvents(seatPerspective(before,seat),seatPerspective(state,seat),batch).records)
    .toMatchObject([{victoryPath:'domination',civIds:[rival.id]}]);
});

it('records one quiet spacecraft milestone per project and never names an unmet attacker', () => {
  const {before,state,human,rival,home} = campaign();
  const {records,notices} = campaignEvents(before,state,[
    {type:'PRODUCTION_COMPLETED',kind:'project',id:'fuel',cityId:home.id},
    {type:'PRODUCTION_COMPLETED',kind:'project',id:'propulsion',cityId:home.id},
    {type:'VICTORY_STAGES_EARNED',civId:human.id,stageIds:['first_module']},
    {type:'GLOBAL_ALERT',civId:rival.id,project:'world_bank',turn:50},
  ]);
  expect(notices).toEqual([]);
  expect(records).toHaveLength(3);
  expect(records.map(e=>e.victoryPath)).toEqual(['tech',undefined,'economic']);
  const stranger = state.civs.find(c=>c !== human && c !== rival && c.templateId !== 'barbarians')!;
  state.diplomacy[pairKey(human.id,rival.id)] = {met:true,status:'peace',deals:[],contested:0};
  before.diplomacy[pairKey(human.id,rival.id)] = state.diplomacy[pairKey(human.id,rival.id)]!;
  delete state.diplomacy[pairKey(human.id,stranger.id)];
  const loss = campaignEvents(before,state,[{type:'SPACESHIP_GROUNDED',civId:rival.id,byCivId:stranger.id}]);
  expect(loss.notices).toEqual([]);
  expect(loss.records[0]).toMatchObject({victoryPath:'tech',civIds:[rival.id],body:expect.stringContaining('An unidentified force')});
  delete state.diplomacy[pairKey(human.id,rival.id)];
  before.civs.find(c=>c.id === rival.id)!.arrivalTurn = 50;
  expect(campaignEvents(before,state,[{type:'SPACESHIP_GROUNDED',civId:rival.id,byCivId:stranger.id}]).records)
    .toMatchObject([{title:'A distant civilization’s spaceship cannot land',civIds:[],victoryPath:'tech'}]);
});

it('reports a rival takeover of the United Nations only after the viewing seat witnesses it', () => {
  const {before,state,human,rival} = campaign();
  const city = Object.values(state.cities).find(c=>c.ownerCivId === rival.id)!;
  const successor = state.civs.find(c=>c !== human && c !== rival && c.templateId !== 'barbarians')!;
  city.wonders = ['united_nations'];
  city.ownerCivId = successor.id;
  state.diplomacy[pairKey(human.id,successor.id)] = {met:true,status:'peace',deals:[],contested:0};
  before.diplomacy[pairKey(human.id,successor.id)] = state.diplomacy[pairKey(human.id,successor.id)]!;
  const change: SimEvent = {type:'CITY_FLIPPED',cityId:city.id,from:rival.id,to:successor.id};
  human.visibleBitset.fill(0);
  expect(campaignEvents(before,state,[change]).records).toEqual([]);
  setBit(human.visibleBitset,getTileIndex(city.pos.x,city.pos.y,state.map.width));
  const {records,notices} = campaignEvents(before,state,[change]);
  expect(notices).toEqual([]);
  expect(records).toMatchObject([{victoryPath:'cultural',passiveRecap:true,civIds:[successor.id]}]);
});

it('dates a discovery on an automatic march to the incoming turn', () => {
  const {before, state, human} = campaign();
  state.turn = before.turn + 1;
  const {records} = campaignEvents(before, state, [
    {type:'TURN_ENDED', civId:'civ_barbarians', nextCivId:human.id, turn:state.turn},
    {type:'SITE_DISCOVERED', civId:human.id, site:'ruins', pos:{x:2,y:3}, reward:{kind:'gold',amount:20}},
  ]);
  expect(records).toContainEqual(expect.objectContaining({title:'Ancient ruins explored', turn:state.turn}));
});

function campaign() {
  const before = createInitialGameState(2026, 44, 28, 6, 'rome', 'Prince', {worldType: 'Frontier', startingForces: 'Established'});
  const state = structuredClone(before);
  const human = state.civs.find(civ => civ.isHuman)!;
  const rival = state.civs.find(civ => civ.templateId === 'egypt')!;
  const home = Object.values(state.cities).find(city => city.ownerCivId === human.id)!;
  return { before, state, human, rival, home };
}

it('pairs an era with its discovery and groups Great People earned together', () => {
  const { before, state, human } = campaign();
  const events: SimEvent[] = [
    { type: 'ERA_ADVANCED', civId: human.id, era: 2 },
    { type: 'TECH_UNLOCKED', civId: human.id, techId: 'monarchy' },
    { type: 'GREAT_PERSON', civId: human.id, count: 2 },
  ];
  const reports = majorEvents(before, state, events);
  expect(reports.map(report => report.title)).toEqual(['Monarchy researched', '2 Great People emerge']);
  expect(reports[0]).toMatchObject({ reveal: 'Civic completed', body: expect.stringContaining('Rome enters the Medieval Era'),
    rewards: { label: 'Unlocks', items: expect.arrayContaining([expect.objectContaining({ key: 'techs/monarchy', image: '/assets/governments/monarchy.webp' })]) } });
  expect(reports[0]!.body).toContain('Legions');
  expect(reports[1]!.body).toContain('2 cultural milestones');
});

it('illustrates a building even when it has the same name as the completed technology', () => {
  const { before, state, human } = campaign();
  const { notices, records } = campaignEvents(before, state, [{ type: 'TECH_UNLOCKED', civId: human.id, techId: 'university' }]);
  expect(notices[0]).toMatchObject({ reveal: 'Technology completed', rewards: { label: 'Unlocks',
    items: expect.arrayContaining([{ key: 'buildings/university', name: 'University', image: '/assets/city-ledger/projects/university.webp' }]) } });
  expect(records[0]!.body).toContain('University');
});

it('relates discoveries to the owner’s fielded units and cultural milestones to the goal', () => {
  const {before,state,human} = campaign();
  const guard = Object.values(state.units).find(u => u.ownerCivId === human.id && u.typeId === 'warrior')!;
  guard.typeId = 'musketman';
  human.unlockedTechs.push('rifling');
  human.culturalMilestones = 6;
  const reports = majorEvents(before,state,[
    {type:'TECH_UNLOCKED',civId:human.id,techId:'rifling'}, {type:'GREAT_PERSON',civId:human.id},
  ]);
  expect(reports.find(n => n.title.includes('Rifling'))?.body).toContain('3 units can now upgrade (Musketman → Rifleman and Warrior → Rifleman)');
  // Warriors skip the Swordsman and Musketman steps, which wait on Iron and Saltpeter this court lacks.
  expect(reports.find(n => n.title.includes('Great Person'))?.body).toContain('6 milestones. Cultural victory requires ' + BALANCE.culture.milestoneTarget);
  state.conquestOnly = true;
  expect(majorEvents(before,state,[{type:'GREAT_PERSON',civId:human.id}])[0]!.body).not.toContain('Cultural victory');
});

it('announces new contact once and keeps private research and everyday production quiet', () => {
  const { before, state, human, rival, home } = campaign();
  const pair = pairKey(human.id, rival.id);
  before.diplomacy[pair] = { met: false, status: 'peace', deals: [], contested: 0 };
  state.diplomacy[pair] = { ...before.diplomacy[pair], met: true };
  const events: SimEvent[] = [
    { type: 'TECH_UNLOCKED', civId: rival.id, techId: 'pottery' },
    { type: 'GREAT_PERSON', civId: rival.id },
    { type: 'PRODUCTION_COMPLETED', cityId: home.id, kind: 'unit', id: 'warrior' },
    { type: 'CITY_GREW', cityId: home.id, population: 2 },
  ];
  expect(majorEvents(before, state, events).map(n => n.title)).toEqual(['First contact with Egypt']);
  expect(majorEvents(state, state, events)).toEqual([]);
});

it('identifies a lost patrol from its pre-battle unit, including a ranged kill', () => {
  const {before, state, human, rival} = campaign();
  const guard = Object.values(before.units).find(u => u.ownerCivId === human.id && u.typeId === 'warrior')!;
  const enemy = Object.values(before.units).find(u => u.ownerCivId === rival.id && u.typeId === 'warrior')!;
  delete state.units[guard.id];
  const attack = {attackerId:enemy.id, defenderId:guard.id, target:guard.pos, terrain:null, defenderHpAfter:0};
  const {records} = campaignEvents(before, state, [{...attack, type:'COMBAT_RESOLVED', attackerWon:true, attackerHpAfter:1}]);
  expect(records).toContainEqual(expect.objectContaining({title:'Battle lost', body:expect.stringContaining('Enemy Warrior defeated your Warrior')}));
  enemy.typeId = 'archer';
  const ranged = campaignEvents(before, state, [{...attack, type:'RANGED_ATTACK_RESOLVED', damage:2}]);
  expect(ranged.records).toContainEqual(expect.objectContaining({body:expect.stringContaining('Enemy Archer hit your Warrior')}));
});

it('reports city loss through combat or loyalty, and gives the endgame priority', () => {
  const { before, state, human, rival, home } = campaign();
  home.ownerCivId = rival.id;
  const capture: SimEvent = { type: 'COMBAT_RESOLVED', attackerId: 'invader', defenderId: null, target: home.pos,
    attackerHpAfter: 10, defenderHpAfter: 0, attackerWon: true, terrain:null, capturedCityId: home.id };
  const flip: SimEvent = { type: 'CITY_FLIPPED', cityId: home.id, from: human.id, to: rival.id };
  for (const event of [capture, flip]) {
    const report = majorEvents(before,state,[event])[0]!;
    expect(report.body).toContain('You hold 0 of 6 original capitals');
    expect(report).toMatchObject({ title: 'Rome lost', urgent: true, body: expect.stringContaining('Egypt') });
  }
  state.winner = { civId: rival.id, victoryType: 'domination' };
  const { notices, records } = campaignEvents(before, state, [capture, { type: 'VICTORY', ...state.winner }]);
  expect(notices).toEqual([]);
  expect(records.map(entry => entry.title)).toEqual(['Rome lost', 'Defeat']);
});

it('explains recovery from a lost launch capital without offering a finished or scenario-only race', () => {
  const { before, state, human, rival, home } = campaign();
  const fallback = { ...home, id: 'city_rome_2', name: 'Antium', isCapital: true };
  state.cities[fallback.id] = fallback;
  home.ownerCivId = rival.id;
  home.isCapital = false;
  human.unlockedTechs.push('rocketry');
  const palace: SimEvent = { type:'CAPITAL_MOVED', civId:human.id, cityId:fallback.id };
  const report = () => majorEvents(before,state,[palace])[0]?.body;
  expect(report()).toContain('Open Antium in Cities');
  expect(report()).toContain('Recover Rome to launch a spaceship.');
  state.conquestOnly = true;
  expect(report()).not.toContain('spaceship');
  fallback.ownerCivId = rival.id;
  expect(report()).toBeUndefined();
});

it('announces public wonders without revealing an unmet builder and shows project deadlines', () => {
  const { before, state, human, rival } = campaign();
  const city = Object.values(state.cities).find(c => c.ownerCivId === rival.id)!;
  delete state.diplomacy[pairKey(human.id, rival.id)];
  const reports = majorEvents(before, state, [
    { type: 'PRODUCTION_COMPLETED', cityId: city.id, kind: 'wonder', id: 'united_nations' },
    { type: 'GLOBAL_ALERT', civId: rival.id, project: 'spaceship', turn: 77 },
  ]);
  expect(reports[0]!.body).toContain('A distant civilization');
  expect(reports[0]!.body).not.toContain(city.name);
  expect(reports[1]).toMatchObject({ body: expect.stringContaining('turn 77'), urgent: true });
});

it('indexes shared reports under both participants and keeps anonymous world news anonymous after contact', () => {
  const { before, state, human, rival, home } = campaign();
  const pair = pairKey(human.id, rival.id);
  delete before.diplomacy[pair];
  const project: SimEvent = { type: 'GLOBAL_ALERT', civId: rival.id, project: 'spaceship', turn: 12 };
  const distant = campaignEvents(before, before, [project]).records[0]!;
  expect(distant).toMatchObject({ title: 'A distant civilization launched a spaceship', civIds: [] });
  state.diplomacy[pair] = { met: true, status: 'peace', deals: [], contested: 0 };
  const { records } = campaignEvents(before, state, [
    { type: 'CITY_GREW', cityId: home.id, population: 3 },
    { type: 'DIPLOMACY_CHANGED', action: 'TRADE_DEAL', civId: rival.id, targetCivId: human.id },
    project,
  ]);
  expect(records.map(({title, civIds}) => [title, civIds])).toEqual([
    ['First contact with Egypt', [human.id, rival.id]], ['Egypt launched a spaceship', [rival.id]],
    [home.name + ' grew', [human.id]], ['Trade agreement signed', [human.id, rival.id]],
  ]);
  expect(restoreHistory([distant, ...records], state)).toEqual([distant, ...records]);
});

it('keeps incoming trade terms in the receiving player’s court record after loading a save', () => {
  const {before,state,human,rival} = campaign();
  state.diplomacy[pairKey(human.id,rival.id)] = {met:true,status:'peace',deals:[],contested:0};
  const {records} = campaignEvents(before,state,[{type:'DIPLOMACY_CHANGED',action:'TRADE_DEAL',civId:rival.id,
    targetCivId:human.id,terms:{offer:{gold:0,resources:['silk']},request:{gold:5,resources:[]}}}]);
  const exchanges = restoreHistory(JSON.parse(JSON.stringify(records)),state).filter(e => e.diplomatic);
  expect(exchanges).toHaveLength(1);
  expect(exchanges[0]?.body).toContain('You gave Egypt 5 gold. Egypt gave you Silk.');
  expect(exchanges[0]?.civIds).toEqual([human.id,rival.id]);
});

it('attributes identifiable legacy reports and preserves ambiguous entries in the full timeline', () => {
  const { state, human, rival } = campaign();
  state.diplomacy[pairKey(human.id, rival.id)] = { met: true, status: 'peace', deals: [], contested: 0 };
  const legacy = [
    {turn: 1, title: 'The first settlers', body: 'Your settlers set out to found a capital.'},
    {turn: 2, title: 'Egypt declared war on you', body: 'Your units and cities are open to attack.'},
    {turn: 3, title: 'Egypt eliminated', body: 'Egypt is out of the campaign.'},
    {turn: 4, title: 'United Nations completed', body: 'A distant civilization completed United Nations.'},
  ];
  const restored = restoreHistory([...legacy, null], state);
  expect(restored.map(entry => entry.civIds)).toEqual([[human.id], [human.id, rival.id], [rival.id], []]);
  expect(restored.map(({civIds, ...entry}) => entry)).toEqual(legacy);
});

it('keeps diplomatic dispatches private to involved seats and the original reason in the saved journal', () => {
  const {before, state, human, rival} = campaign();
  for (const s of [before, state]) s.diplomacy[pairKey(human.id, rival.id)] = {met:true, status:'war', contested:0, deals:[]};
  const declaration: SimEvent = {type:'DIPLOMACY_CHANGED', action:'DECLARE_WAR', civId:rival.id, targetCivId:human.id, motive:'lost-cities'};
  const report = campaignEvents(before, state, [declaration]);
  expect(report.notices[0]?.body).toContain('recover cities founded by its people');
  expect(restoreHistory(report.records, state)[0]).toMatchObject({body:report.records[0]!.body, dispatchFrom:rival.id, diplomatic:true});
  expect(report.records[0]?.dispatchFrom).toBe(rival.id);
  const outsider = state.civs.findIndex(c => c.id !== human.id && c.id !== rival.id);
  expect(campaignEvents(seatPerspective(before, outsider), seatPerspective(state, outsider), [declaration]).records).toEqual([]);
  const legacy = campaignEvents(before, state, [{...declaration, motive:undefined}]);
  expect(legacy.notices[0]?.body).not.toContain('recover cities');
});

it('quietly records an expired or changed peace proposal for its signatories', () => {
  const {before,state,human,rival} = campaign();
  const key = pairKey(human.id,rival.id);
  state.diplomacy[key] = {status:'war',met:true,contested:0,deals:[],aggressor:rival.id,warAim:{kind:'resource',resource:'iron'}};
  before.diplomacy[key] = structuredClone(state.diplomacy[key]);
  const offer = {id:'offer',kind:'peace',settleAim:true,aim:{kind:'resource',resource:'iron'},fromCivId:rival.id,
    toCivId:human.id,expiresTurn:state.turn} as const;
  before.pendingOffers = [offer];
  state.turn++;
  const expired = campaignEvents(before,state,[]);
  expect(expired.notices).toEqual([]);
  expect(expired.records).toMatchObject([{title:'Peace proposal lapsed',body:expect.stringContaining('response deadline passed'),civIds:[human.id,rival.id]}]);
  const outside = state.civs.findIndex(c => c.id !== human.id && c.id !== rival.id);
  expect(campaignEvents(seatPerspective(before,outside),seatPerspective(state,outside),[]).records).toEqual([]);
  state.turn--;
  delete state.diplomacy[key].warAim;
  expect(campaignEvents(before,state,[]).records[0]?.body).toContain('stated aim behind this proposal has changed');
});

it('warns the player, urgently and by name, when rivals start counting them close to victory', () => {
  const {before,state,human,rival} = campaign();
  const batch: SimEvent[] = [
    {type:'RIVALS_ALARMED',civId:human.id,rivalIds:[rival.id],triggers:['12 cultural milestones']},
    {type:'RIVALS_ALARMED',civId:rival.id,rivalIds:[human.id],triggers:['a treasury of 9,000 gold']},
  ];
  const notices = majorEvents(before,state,batch).filter(n=>n.title.includes('nearing victory'));
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({urgent:true,title:'Egypt sees you nearing victory'});
  expect(notices[0]!.body).toContain('Your 12 cultural milestones alarmed a rival court');
});

it('records the one-time reward that came with newly earned stages', () => {
  const {before,state,human} = campaign();
  const {records} = campaignEvents(before,state,[{type:'VICTORY_STAGES_EARNED',civId:human.id,stageIds:['first_reserve'],reward:{gold:15,science:0}}]);
  expect(records).toContainEqual(expect.objectContaining({title:'Stage reward',body:'+15 gold',civIds:[human.id]}));
});
