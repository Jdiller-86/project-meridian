import { BUILDINGS_BY_ID, CIVS_BY_ID, GOVERNMENTS_BY_ID, IMPROVEMENTS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { isEliminated, type GameState, type SimEvent } from '@meridian/sim-core';
import { majorEvents, type EventNotice } from './majorEvents.js';
import { describeSide } from './dealTable.js';

export interface HistoryEntry {
  turn: number;
  title: string;
  body: string;
}

export function openingHistory(state: GameState): HistoryEntry[] {
  const human = state.civs.find(c => c.isHuman)!;
  const capital = Object.values(state.cities).find(city => city.isCapital && city.ownerCivId === human.id);
  if (!capital) return [{ turn: state.turn, title: 'The first settlers', body: 'Your settlers set out to found a capital.' }];
  return [{ turn: state.turn, title: capital.name + ' founded', body: capital.name + ' became your capital.' }];
}

export function campaignEvents(before: GameState, state: GameState, events: SimEvent[]) {
  const reports: EventNotice[] = majorEvents(before, state, events);
  const turn = before.turn;
  const entries = reports.map(({ title, body, rewards }) => {
    const summary = rewards?.items.length
      ? rewards.label + ' ' + new Intl.ListFormat('en').format(rewards.items.map(item => item.name)) + '.'
      : '';
    return { turn, title, body: [body, summary].filter(Boolean).join(' ') };
  });
  const human = state.civs.find(c => c.isHuman)!;
  for (const event of events) {
    if (event.type === 'CIV_ELIMINATED' && event.civId === human.id) {
      entries.push({turn, title: 'Defeat', body: 'Your civilization was eliminated.'});
    } else if (event.type === 'GOVERNMENT_ADOPTED' && event.civId === human.id) {
      const g = GOVERNMENTS_BY_ID[event.governmentId]!;
      entries.push({turn, title: g.name + ' adopted', body: 'Each city now gains ' + g.amount + ' extra ' + g.yieldType + ' per turn.'});
    } else if (event.type === 'VICTORY') {
      const winner = state.civs.find(c => c.id === event.civId)!;
      const kind = event.victoryType === 'tech' ? 'technology' : event.victoryType;
      entries.push({turn, title: winner.isHuman ? 'Victory' : 'Defeat', body: CIVS_BY_ID[winner.templateId]!.name + (kind === 'economic' ? ' won an ' : ' won a ') + kind + ' victory.'});
    } else if (event.type === 'TILE_IMPROVED') {
      const city = state.cities[event.cityId];
      if (city?.ownerCivId === human.id) entries.push({turn, title: IMPROVEMENTS_BY_ID[event.improvement]!.name + ' built',
        body: city.name + ' improved the plot at (' + event.tile.x + ', ' + event.tile.y + ').'});
    } else if (event.type === 'CITY_GREW' || event.type === 'PRODUCTION_COMPLETED') {
      const city = state.cities[event.cityId];
      if (city?.ownerCivId !== human.id) continue;
      if (event.type === 'CITY_GREW') {
        entries.push({turn, title: city.name + ' grew', body: 'Population reached ' + event.population + '.'});
      } else if (event.kind !== 'wonder') {
        const unit = event.kind === 'unit';
        const name = (unit ? UNITS_BY_ID[event.id] : BUILDINGS_BY_ID[event.id])!.name;
        entries.push({turn, title: name + (unit ? ' trained' : ' completed'), body: (unit ? 'Trained in ' : 'Built in ') + city.name + '.'});
      }
    } else if (event.type === 'DIPLOMACY_CHANGED' && event.action === 'TRADE_DEAL' &&
        (event.civId === human.id || event.targetCivId === human.id)) {
      const rival = state.civs.find(c => c.id === (event.civId === human.id ? event.targetCivId : event.civId))!;
      const name = CIVS_BY_ID[rival.templateId]!.name;
      if (event.terms) {
        const playerOffered = event.civId === human.id;
        const given = describeSide(playerOffered ? event.terms.offer : event.terms.request);
        const received = describeSide(playerOffered ? event.terms.request : event.terms.offer);
        const body = [given && 'You gave ' + name + ' ' + given + '.', received && name + ' gave you ' + received + '.'].filter(Boolean).join(' ');
        entries.push({turn, title: given && received ? 'Trade agreement signed' : 'Diplomatic gift', body});
      } else entries.push({turn, title: 'Trade agreement signed', body: 'Your civilization signed a trade agreement with ' + name + '.'});
    } else if (event.type === 'COMBAT_RESOLVED' && !event.capturedCityId) {
      const attacker = before.units[event.attackerId];
      const defender = event.defenderId ? before.units[event.defenderId] : undefined;
      if (attacker?.ownerCivId !== human.id && defender?.ownerCivId !== human.id) continue;
      const withdrew = event.withdrew;
      const won = (attacker?.ownerCivId === human.id) === event.attackerWon;
      entries.push({turn, title: withdrew ? 'Cavalry withdrew' : won ? 'Battle won' : 'Battle lost',
        body: 'Battle at (' + event.target.x + ', ' + event.target.y + ').'});
    }
  }
  return { notices: state.winner || isEliminated(state, human) ? [] : reports, records: entries };
}

export function bindEventHistory(read: () => HistoryEntry[]) {
  const dialog = document.querySelector<HTMLDialogElement>('#event-history')!;
  const scroll = dialog.querySelector<HTMLElement>('.chronicle-pages')!;
  function render() {
    const entries = read();
    const fragment = document.createDocumentFragment();
    let group: HTMLOListElement | undefined;
    let turn: number | undefined;
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index]!;
      if (entry.turn !== turn || !group) {
        turn = entry.turn;
        const heading = document.createElement('h3');
        heading.textContent = 'Turn ' + turn;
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
      empty.textContent = 'Future discoveries, battles, and city reports will appear here.';
      fragment.append(empty);
    }
    scroll.replaceChildren(fragment);
  }
  function open() {
    render();
    dialog.showModal();
    scroll.scrollTop = 0;
    dialog.querySelector('button')!.focus();
  }
  document.getElementById('btn-history')!.onclick = open;
  document.getElementById('endgame-history')!.onclick = open;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  return () => { if (dialog.open) render(); };
}
