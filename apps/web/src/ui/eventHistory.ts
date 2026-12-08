import { recentReports, renderTurnReport } from './turnReport.js';
import { programReward } from './cityPrograms.js';
import { spyReport } from './espionage.js';
import { campaignDate } from './campaignYear.js';
import { scenarioById, TECHS_BY_ID, BUILDINGS_BY_ID, CIVS_BY_ID, GOVERNMENTS_BY_ID, IMPROVEMENTS_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID, VICTORY_STAGES } from '@meridian/content';
import { DELEGATION_COST, TRADE_DURATION, isEliminated, relation, type GameState, type SimEvent } from '@meridian/sim-core';
import { governmentBenefit } from './codexEntries.js';
import { perkSummary } from './perks.js';
import { majorEvents } from './majorEvents.js';
import { describeSide } from './dealTable.js';
import { combatGround } from './combatGround.js';
import { playerCombatants } from './combatParticipants.js';
import { supplyChanges } from './productionSupply.js';
import { paths, type Path } from './victoryPaths.js';

export interface HistoryEntry {
  cityId?: string;
  turn: number;
  title: string;
  body: string;
  civIds?: string[];
  diplomatic?: true;
  dispatchFrom?: string;
  victoryPath?: Path;
  victoryStage?: true;
  passiveRecap?: true;
}

const significantStages = new Set(['rival_capital','charter_bank','first_branch','twelve_milestones','apollo','first_module']);
const victoryStageTitle = 'Victory path goals reached';

export function openingHistory(state: GameState): HistoryEntry[] {
  const human = state.civs.find(c => c.isHuman)!;
  if (state.scenarioId) {
    const s = scenarioById(state.scenarioId)!;
    return [{turn:state.turn,civIds:[human.id],title:s.name,body:s.brief}];
  }
  const capital = Object.values(state.cities).find(city => city.isCapital && city.ownerCivId === human.id);
  if (!capital) return [{ turn: state.turn, civIds: [human.id], title: 'The first Settler', body: 'Your Settler sets out to found a capital.' }];
  return [{ turn: state.turn, civIds: [human.id], title: capital.name + ' founded', body: capital.name + ' became your capital.' }];
}

export function campaignEvents(before: GameState, state: GameState, events: SimEvent[]) {
  const reports = majorEvents(before, state, events);
  const turn = before.turn;
  const entries: HistoryEntry[] = reports.map(({ title, body, rewards, civIds, reveal, diplomatic, dispatchFrom, victoryPath, historyOnly }) => {
    const summary = rewards?.items.length
      ? rewards.label + ' ' + new Intl.ListFormat('en').format(rewards.items.map(item => item.name)) + '.'
      : '';
    // A queued march can discover a site after the turn counter advances.
    return { turn: reveal === 'Expedition report' ? state.turn : turn, title, body: [body, summary].filter(Boolean).join(' '), civIds,
      ...(diplomatic && {diplomatic}), ...(dispatchFrom && {dispatchFrom}), ...(historyOnly && {passiveRecap:true}),
      ...(victoryPath && !state.scenarioId && (!state.conquestOnly || victoryPath === 'domination') && {victoryPath}) };
  });
  const human = state.civs.find(c => c.isHuman)!;
  const record = (title: string, body: string, civIds = [human.id], diplomatic?: true) => entries.push({turn, title, body, civIds, ...(diplomatic && {diplomatic})});
  for (const change of supplyChanges(before,state,human)) entries.push({turn, ...change, civIds:[human.id]});
  for (const event of events) {
    if (event.type === 'CIV_ELIMINATED' && event.civId === human.id) {
      record('Defeat', 'Your civilization was eliminated.');
    } else if (event.type === 'GOVERNMENT_ADOPTED' && event.civId === human.id) {
      const g = GOVERNMENTS_BY_ID[event.governmentId]!;
      record(g.name + ' adopted', governmentBenefit(g) + '.' + (g.perk ? ' ' + perkSummary(g.perk, g.yieldType) : ''));
    } else if (event.type === 'SPY_RESOLVED') {
      const detail = spyReport(before, event, human.id);
      if (detail) record(event.success ? 'Espionage report' : 'Spy captured', detail,
        event.success && event.rivalId === human.id ? [human.id] : [event.civId, event.rivalId]);
    } else if (event.type === 'RESEARCH_INSIGHT' && event.civId === human.id) {
      const tech = TECHS_BY_ID[event.techId]!;
      record(tech.name + ' insight', tech.insight!.hint + ' · Completed. Saved ' + event.amount + ' science.');
    } else if (event.type === 'VICTORY_STAGES_EARNED' && event.civId === human.id) {
      const covered = new Set(reports.flatMap(report=>report.coversStages ?? []));
      const routine: string[] = [];
      for (const path of Object.keys(paths) as Path[]) {
        if (state.scenarioId || (state.conquestOnly && path !== 'domination')) continue;
        const milestones = VICTORY_STAGES[path].filter(stage=>event.stageIds.includes(stage.id) && !covered.has(stage.id));
        const notable = milestones.filter(stage=>significantStages.has(stage.id));
        if (notable.length) entries.push({turn,title:victoryStageTitle,body:notable.map(stage=>stage.label).join(' · '),
          civIds:[human.id],victoryStage:true,victoryPath:path,passiveRecap:true});
        routine.push(...milestones.filter(stage=>!significantStages.has(stage.id)).map(stage=>stage.label));
      }
      if (routine.length) entries.push({turn,title:victoryStageTitle,body:routine.join(' · '),civIds:[human.id],victoryStage:true,passiveRecap:true});
      const reward = [event.reward?.gold ? '+' + event.reward.gold + ' gold' : '', event.reward?.science ? '+' + event.reward.science + ' science' : ''].filter(Boolean);
      if (reward.length) entries.push({turn,title:'Stage reward',body:reward.join(' · '),civIds:[human.id],passiveRecap:true});
    } else if (event.type === 'CONQUEST_CONTINUED') {
      record('Conquest continued', 'The campaign resumed. Total conquest now requires control of every city.');
    } else if (event.type === 'VICTORY') {
      const winner = state.civs.find(c => c.id === event.civId)!;
      const kind = event.victoryType === 'tech' ? 'technology' : event.victoryType;
      const name = winner.isHuman || relation(state, human.id, winner.id).met ? CIVS_BY_ID[winner.templateId]!.name : 'A distant civilization';
      const scenario = state.scenarioId && scenarioById(state.scenarioId);
      record(winner.isHuman ? 'Victory' : 'Defeat', scenario ? scenario.name + ' complete. ' + scenario.ending :
        name + (kind === 'economic' ? ' won an ' : ' won a ') + kind + ' victory.', [human.id, winner.id]);
    } else if (event.type === 'UNIT_PURCHASED' && state.units[event.unitId]?.ownerCivId === human.id) {
      const name = UNITS_BY_ID[state.units[event.unitId]!.typeId]!.name;
      record(name + ' purchased', state.cities[event.cityId]!.name + ' recruited a ' + name + ' for ' + event.costGold + ' gold.');
    } else if (event.type === 'UNIT_UPGRADED' && state.units[event.unitId]?.ownerCivId === human.id) {
      record(UNITS_BY_ID[event.fromTypeId]!.name + ' upgraded', 'Refitted as ' + UNITS_BY_ID[event.toTypeId]!.name + ' for ' + event.costGold + ' gold.');
    } else if (event.type === 'RAILWAY_WORK' && event.status !== 'building') {
      const home = state.cities[event.cityId], dest = state.cities[event.destinationId];
      if (home?.ownerCivId === human.id && dest)
        record(event.status === 'complete' ? 'Railway completed' : 'Railway commissioned', home.name + ' – ' + dest.name);
    } else if (event.type === 'CARAVAN_ROUTE') {
      const home = before.cities[event.cityId] ?? state.cities[event.cityId];
      const host = before.cities[event.destinationId] ?? state.cities[event.destinationId];
      if (!home || !host) continue;
      const own = home.ownerCivId === human.id;
      const hostPaid = event.status === 'returned' && host.ownerCivId === human.id && event.hostGold;
      if (!own && !hostPaid) continue;
      const towns = home.name + ' – ' + host.name;
      const earnings = event.food ? event.food + ' food for ' + home.name : (own ? event.gold : event.hostGold) + ' gold for your treasury';
      const detail = event.status === 'returned' ? earnings + '.' : event.status === 'interrupted'
        ? 'The route closed. The unfinished trip earned no payment.' : event.status === 'recalled'
        ? 'The caravan is ready for a new assignment.' : 'The caravan has set out.';
      record(event.status === 'returned' ? (event.freight ? 'Rail freight delivery' : 'Caravan delivery') : 'Caravan ' + event.status,
        towns + ' · ' + detail, [home.ownerCivId, host.ownerCivId]);
    } else if (event.type === 'TILE_TERRAFORMED') {
      const city = state.cities[event.cityId];
      if (city?.ownerCivId === human.id) record('Earthworks completed', city.name + ' · ' +
        TERRAIN_BY_ID[event.from]!.name + ' → ' + TERRAIN_BY_ID[event.to]!.name + ' at (' +
        event.tile.x + ', ' + event.tile.y + ') for ' + event.gold + ' gold.');
    } else if (event.type === 'TILE_IMPROVED') {
      const city = state.cities[event.cityId];
      if (city?.ownerCivId === human.id) record(IMPROVEMENTS_BY_ID[event.improvement]!.name + ' built',
        city.name + ' improved the plot at (' + event.tile.x + ', ' + event.tile.y + ').');
    } else if (event.type === 'CITY_GREW' || event.type === 'PRODUCTION_COMPLETED') {
      const city = state.cities[event.cityId];
      if (city?.ownerCivId !== human.id) continue;
      if (event.type === 'CITY_GREW') {
        record(city.name + ' grew', 'Population reached ' + event.population + '.');
      } else if (event.kind !== 'wonder' && BUILDINGS_BY_ID[event.id]?.kind !== 'module') {
        const unit = event.kind === 'unit';
        const name = (unit ? UNITS_BY_ID[event.id] : BUILDINGS_BY_ID[event.id])!.name;
        const reward = programReward(event.id);
        record(name + (unit ? ' trained' : ' completed'), reward ? city.name + ' earned ' + reward + '.' :
          (unit ? 'Trained in ' : 'Built in ') + city.name + '.');
      }
    } else if (event.type === 'DIPLOMACY_OFFER_RESOLVED' && !event.accepted && event.kind !== 'tribute' &&
        (event.fromCivId === human.id || event.toCivId === human.id)) {
      const rival = state.civs.find(c => c.id === (event.fromCivId === human.id ? event.toCivId : event.fromCivId))!;
      const name = CIVS_BY_ID[rival.templateId]!.name;
      record('Proposal declined', event.fromCivId === human.id
        ? name + ' declined your ' + event.kind + ' proposal.'
        : 'You declined ' + name + '’s ' + event.kind + ' proposal.', [human.id, rival.id], true);
    } else if (event.type === 'DIPLOMACY_CHANGED' && event.action === 'SEND_DELEGATION' &&
        [event.civId,event.targetCivId].includes(human.id)) {
      const actor = state.civs.find(c => c.id === (event.civId === human.id ? event.targetCivId : event.civId))!;
      const name = CIVS_BY_ID[actor.templateId]!.name;
      record('Delegation received', event.civId === human.id ? 'Your envoys arrived in ' + name + '. You paid ' + DELEGATION_COST + ' gold. Their court gains +2 opinion of you, and you can read its treasury and cultural milestones in Relationship.' :
        name + ' established a delegation at your court. Its envoys can now read your treasury and cultural milestones.', [human.id,actor.id], true);
    } else if (event.type === 'DIPLOMACY_CHANGED' && event.action === 'TRADE_DEAL' &&
        (event.civId === human.id || event.targetCivId === human.id)) {
      const rival = state.civs.find(c => c.id === (event.civId === human.id ? event.targetCivId : event.civId))!;
      const name = CIVS_BY_ID[rival.templateId]!.name;
      if (event.terms) {
        const playerOffered = event.civId === human.id;
        const given = describeSide(playerOffered ? event.terms.offer : event.terms.request);
        const received = describeSide(playerOffered ? event.terms.request : event.terms.offer);
        const supply = event.terms.offer.resources.length || event.terms.request.resources.length;
        const body = [given && 'You gave ' + name + ' ' + given + '.', received && name + ' gave you ' + received + '.',
          supply && 'Resource supply agreed through turn ' + (state.turn + TRADE_DURATION - 1) + '.'].filter(Boolean).join(' ');
        record(given && received ? 'Trade agreement signed' : 'Diplomatic gift', body, [human.id, rival.id], true);
      } else record('Trade agreement signed', 'Your civilization signed a trade agreement with ' + name + '.', [human.id, rival.id], true);
    } else if (event.type === 'CITY_STARVED' && state.cities[event.cityId]?.ownerCivId === human.id) {
      record(state.cities[event.cityId]!.name + ' starved', 'Food ran out and the city shrank to population ' + event.population + '.');
    } else if (event.type === 'QUEUE_ITEM_DROPPED' && state.cities[event.cityId]?.ownerCivId === human.id) {
      const item = event.kind === 'unit' ? UNITS_BY_ID[event.id] : BUILDINGS_BY_ID[event.id];
      record((item?.name ?? event.id) + ' cancelled', state.cities[event.cityId]!.name + ' can no longer build it. Its production carries into the next order.');
    } else if (event.type === 'RANGED_ATTACK_RESOLVED' || (event.type === 'COMBAT_RESOLVED' && (!event.capturedCityId || event.defenderId))) {
      const sides = playerCombatants(before, event, human.id);
      if (!sides) continue;
      const from = (sides.attacking ? 'Your ' : 'Enemy ') + sides.attacker;
      const to = (sides.attacking ? 'enemy ' : 'your ') + sides.defender;
      const location = '(' + event.target.x + ', ' + event.target.y + ')';
      const terrain = combatGround(event.terrain).summary;
      if (event.type === 'RANGED_ATTACK_RESOLVED') {
        const result = event.damage ? from + ' hit ' + to : from + ' missed ' + to;
        const loss = event.damage && !event.defenderHpAfter ? (event.defenderId ? ' · Unit lost' : ' · Garrison defeated') : '';
        record(event.damage ? 'Bow shot hit' : 'Bow shot missed', result + ' at ' + location + '. ' +
          event.damage + ' damage · ' + event.defenderHpAfter + ' HP left' + loss + '. ' + terrain, sides.civIds);
      } else {
        const won = sides.attacking === event.attackerWon;
        const result = event.withdrew ? from + ' withdrew from ' + to : event.attackerWon ? from + ' defeated ' + to : from + ' was defeated by ' + to;
        record(event.withdrew ? 'Cavalry withdrew' : won ? 'Battle won' : 'Battle lost',
          result + '. Battle at ' + location + '. ' + terrain, sides.civIds);
      }
    }
  }
  // An anonymous world report stays anonymous even after its author is encountered.
  const knownIds = new Set(chronicleCivs(state).map(civ => civ.id));
  for (const entry of entries) entry.civIds = [...new Set(entry.civIds)].filter(id => knownIds.has(id));
  return { notices: state.winner || isEliminated(state, human) ? [] : reports.filter(report=>!report.historyOnly), records: entries };
}

/** Select one recorded decision of each kind, from the chronicle this seat actually saw. */
export function campaignTurningPoints(history: HistoryEntry[], civId: string) {
  const selected = new Map<string, HistoryEntry>();
  for (const entry of history) {
    const own = entry.civIds?.includes(civId);
    if (/ (launched a spaceship|began the World Bank)$/.test(entry.title)) selected.set('deadline',entry);
    else if (own && entry.title.includes(' resumed ') && entry.body.endsWith('The existing order can continue.')) selected.set('production',entry);
    else if (own && (entry.title === 'Trade agreement signed' || /^Peace with /.test(entry.title))) selected.set('treaty',entry);
  }
  return [...selected.values()].sort((a,b) => a.turn - b.turn);
}

function chronicleCivs(state: GameState) {
  const human = state.civs.find(c => c.isHuman)!;
  return [human, ...state.civs.filter(c => c !== human && c.templateId !== 'barbarians' && relation(state, human.id, c.id).met)];
}

// Earlier saves stored only the printed report. Recover participants from
// identifiable report formats and leave ambiguous world news in All events.
export function restoreHistory(raw: unknown, state: GameState): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const civs = chronicleCivs(state);
  const human = civs[0]!.id;
  return raw.flatMap(entry => {
    if (!entry || !Number.isInteger(entry.turn) || typeof entry.title !== 'string' || typeof entry.body !== 'string') return [];
    const {turn, title, body} = entry as HistoryEntry;
    if (Array.isArray(entry.civIds)) {
      const civIds = civs.filter(c => entry.civIds.includes(c.id)).map(c => c.id);
      return [{turn, title, body, ...(entry.diplomatic === true && {diplomatic:true as const}),
        ...(typeof entry.cityId === 'string' && Object.hasOwn(state.cities,entry.cityId) && {cityId:entry.cityId}),
        ...(typeof entry.victoryPath === 'string' && Object.hasOwn(paths,entry.victoryPath) && {victoryPath:entry.victoryPath as Path}),
        ...(entry.victoryStage === true && {victoryStage:true as const}),
        ...(entry.passiveRecap === true && {passiveRecap:true as const}),
        ...(entry.diplomatic === true && civIds.includes(entry.dispatchFrom) && entry.dispatchFrom !== human && {dispatchFrom:entry.dispatchFrom}),
        civIds}];
    }
    for (const civ of civs.slice(1)) {
      const name = CIVS_BY_ID[civ.templateId]!.name;
      if ([name + ' eliminated', name + ' launched a spaceship', name + ' began the World Bank'].includes(title) ||
        (title.endsWith(' completed') && body.startsWith(name + ' completed ')))
        return [{turn, title, body, civIds: [civ.id]}];
      if (['First contact with ' + name, 'Peace with ' + name, 'Alliance with ' + name, 'Friendship with ' + name,
        'You denounced ' + name, name + ' denounced you',
        name + ' declared war on you', 'You declared war on ' + name].includes(title) ||
        (title === 'Delegation received' && (body.startsWith('Your envoys arrived in ' + name + '.') || body.startsWith(name + ' established a delegation'))) ||
        (['Trade agreement signed','Diplomatic gift'].includes(title) && (body.includes('with ' + name + '.') ||
          body.includes('You gave ' + name + ' ') || body.includes(name + ' gave you '))) ||
        (title === 'Defeat' && body.startsWith(name + ' won ')))
        return [{turn, title, body, civIds: [human, civ.id]}];
    }
    const personal = / (founded|grew|trained|adopted|discovered|researched|built|lost|captured|joins your civilization|Era begins|Great People emerge)$/.test(title) ||
      ['The first settlers','The first Settler','A Great Person emerges','An army takes the field','Victory','Defeat','Battle won','Battle lost',
        'Cavalry withdrew','Barbarian camp cleared','Ancient ruins explored','Village visited'].includes(title) || body.startsWith('Built in ');
    return [{turn, title, body, civIds: personal ? [human] : []}];
  });
}

export function bindEventHistory(read: () => HistoryEntry[], game: () => GameState, openCounsel: () => void, openCity: (id:string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#event-history')!;
  const scroll = dialog.querySelector<HTMLElement>('.chronicle-pages')!;
  const tabs = document.getElementById('chronicle-tabs')!;
  let selected = 'all';
  function renderEntries() {
    scroll.setAttribute('aria-labelledby', 'chronicle-tab-' + selected);
    if (selected === 'report') {
      scroll.replaceChildren(renderTurnReport(game(), recentReports(read(), game().turn), () => {
        dialog.close();
        openCounsel();
      }, id => { dialog.close(); openCity(id); }));
      return;
    }
    const entries = selected === 'all' ? read() : read().filter(e => e.civIds?.includes(selected));
    const fragment = document.createDocumentFragment();
    let group: HTMLOListElement | undefined;
    let turn: number | undefined;
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]!;
      if (entry.turn !== turn || !group) {
        turn = entry.turn;
        const heading = document.createElement('h3');
        heading.id = 'chronicle-turn-' + turn;
        heading.tabIndex = -1;
        heading.textContent = 'Turn ' + turn + ' · ' + campaignDate(game(),turn);
        group = document.createElement('ol');
        fragment.append(heading, group);
      }
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = entry.title;
      const body = document.createElement('p');
      body.textContent = entry.body;
      item.append(title, body);
      group.append(item);
    }
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.textContent = selected === 'all' ? 'Future discoveries, battles, and city reports will appear here.' : 'No events recorded for this civilization yet.';
      fragment.append(empty);
    }
    scroll.replaceChildren(fragment);
  }
  function render() {
    const civs = chronicleCivs(game());
    if (selected !== 'report' && !civs.some(c => c.id === selected)) selected = 'all';
    const hadFocus = tabs.contains(document.activeElement);
    const filters = [...(game().turn > 1 && !game().winner ? [{id:'report', label:'Turn report', portrait:''}] : []), {id:'all', label:'All events', portrait:''}, ...civs.map(c => ({
      id:c.id, label:CIVS_BY_ID[c.templateId]!.name, portrait:'/assets/diplomacy/' + c.templateId + '.webp',
    }))];
    tabs.replaceChildren(...filters.map(({id, label, portrait}) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'chronicle-tab-' + id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', scroll.id);
      button.setAttribute('aria-selected', String(id === selected));
      button.tabIndex = id === selected ? 0 : -1;
      if (portrait) {
        const image = document.createElement('img');
        image.src = portrait;
        image.alt = '';
        button.append(image);
      }
      button.append(label);
      button.onclick = () => {
        selected = id;
        for (const tab of tabs.querySelectorAll('button')) {
          tab.tabIndex = tab === button ? 0 : -1;
          tab.setAttribute('aria-selected', String(tab === button));
        }
        button.focus();
        renderEntries();
        scroll.scrollTop = 0;
      };
      return button;
    }));
    if (hadFocus) tabs.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    renderEntries();
  }
  tabs.onkeydown = event => {
    const buttons = [...tabs.querySelectorAll('button')];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = {Home: 0, End: buttons.length - 1, ArrowLeft: (i + buttons.length - 1) % buttons.length,
      ArrowRight: (i + 1) % buttons.length}[event.key];
    if (index === undefined) return;
    event.preventDefault();
    buttons[index]?.click();
  };
  function open(tab: 'all' | 'report') {
    selected = tab;
    render();
    dialog.showModal();
    scroll.scrollTop = 0;
    tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]')!.focus();
  }
  const button = document.getElementById('btn-history')!;
  const currentTab = () => game().turn > 1 && !game().winner ? 'report' : 'all';
  button.onclick = () => open(currentTab());
  document.getElementById('endgame-history')!.onclick = () => open('all');
  document.getElementById('result-turns')!.onclick = event => {
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="#chronicle-turn-"]');
    if (!link) return;
    event.preventDefault();
    open('all');
    const heading = document.getElementById(link.hash.slice(1));
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:'start'});
  };
  dialog.querySelector<HTMLButtonElement>('header button')!.onclick = () => dialog.close();
  const refresh = () => {
    button.querySelector('span')!.textContent = currentTab() === 'report' ? 'Turn report' : 'Event history';
    if (dialog.open) render();
  };
  refresh();
  return refresh;
}
