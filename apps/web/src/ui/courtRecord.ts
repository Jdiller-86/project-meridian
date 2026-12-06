import { CIVS_BY_ID, RESOURCES_BY_ID } from '@meridian/content';
import { aimName, aimTerms } from './warTerms.js';
import type { Civilization, GameState, Relation } from '@meridian/sim-core';
import type { HistoryEntry } from './eventHistory.js';

const byId = (id: string) => document.getElementById(id)!;

// Earlier journals saved titles and participants before exchanges had their own marker.
function isExchange(entry: HistoryEntry, player: string, rival: string, nation: string) {
  if (!entry.civIds?.includes(player) || !entry.civIds.includes(rival)) return false;
  return entry.diplomatic || ['Trade agreement signed', 'Diplomatic gift', 'Delegation received',
    'Friendship with ' + nation, 'Alliance with ' + nation, 'Peace with ' + nation, 'Alliance with ' + nation + ' dissolved',
    nation + ' pays tribute', nation + ' refuses tribute', 'Tribute paid to ' + nation, 'You refused ' + nation + '’s demand',
    'You declared war on ' + nation, nation + ' declared war on you', 'You denounced ' + nation,
    nation + ' denounced you'].includes(entry.title);
}

function exchange(entry: HistoryEntry) {
  const title = document.createElement('strong'), turn = document.createElement('small'), body = document.createElement('p');
  title.textContent = entry.title;
  turn.textContent = 'Turn ' + entry.turn;
  body.textContent = entry.body;
  return [turn,title,body];
}

export function renderCourtRecord(pair: Relation, state: GameState, player: Civilization, rival: Civilization, history: HistoryEntry[]) {
  const turn = state.turn;
  const nation = CIVS_BY_ID[rival.templateId]!.name;
  const rows: HTMLElement[] = [];
  function add(name: string, detail: string) {
    const row = document.createElement('li'), title = document.createElement('strong'), note = document.createElement('span');
    title.textContent = name;
    note.textContent = detail;
    row.append(title,note);
    rows.push(row);
  }
  function duration(end: number) {
    const left = end - turn;
    return left + (left === 1 ? ' turn left' : ' turns left') + ' · Ends turn ' + end;
  }
  if (pair.status === 'alliance') add('Alliance', 'Defensive pact: if either court is attacked, the other joins the war. Both courts share city locations.');
  if (pair.status === 'war') {
    if (pair.warAim && pair.aggressor) {
      const beneficiary = pair.aggressor === player.id ? CIVS_BY_ID[player.templateId]!.name : nation;
      add('Stated war aim · ' + aimName(state,pair.warAim), aimTerms(state,pair.warAim,beneficiary,true));
    }
    const ours = pair.warScore?.[player.id] ?? 0, theirs = pair.warScore?.[rival.id] ?? 0;
    add('War score', 'You ' + ours + ' · ' + nation + ' ' + theirs + (pair.aggressor === player.id ? ' · You declared this war' :
      pair.aggressor === rival.id ? ' · ' + nation + ' declared this war' : '') + '. Battles won and cities taken weigh in peace talks.');
  }
  else if ((pair.treaty || (pair.truceUntil ?? 0) > turn) && pair.status === 'peace') add('Peace treaty', (pair.truceUntil ?? 0) > turn ? duration(pair.truceUntil!) + ' · Both courts share city locations.' : 'Both courts share city locations.');
  if ((pair.friendshipUntil ?? 0) > turn) add('Declared friendship', duration(pair.friendshipUntil!));
  if (pair.delegations?.includes(player.id)) add('Your delegation in ' + nation, '+2 opinion until war · Their books are open to you: ' + Math.floor(rival.gold).toLocaleString('en-US') + ' gold, ' + rival.culturalMilestones + ' cultural milestones');
  if (pair.delegations?.includes(rival.id)) add(nation + '’s delegation at your court', 'In residence until war · They can read your treasury and milestones, so a large reserve or a cultural lead can alarm them');
  if ((pair.denouncedUntil ?? 0) > turn) add('Denunciation', duration(pair.denouncedUntil!));
  for (const deal of pair.deals.filter(d => d.expires > turn)) {
    const buying = deal.buyer === player.id;
    add((buying ? 'Importing ' : 'Exporting ') + RESOURCES_BY_ID[deal.resource]!.name,
      (deal.gold ? deal.gold + ' gold ' + (buying ? 'paid' : 'received') + ' · ' : '') + duration(deal.expires));
  }
  byId('dip-deals').replaceChildren(...rows);
  byId('dip-agreements').hidden = !rows.length;
  const records = history.filter(entry => isExchange(entry,player.id,rival.id,nation)).reverse();
  byId('dip-exchanges').hidden = !records.length;
  byId('dip-latest').replaceChildren(...(records[0] ? exchange(records[0]) : []));
  const earlier = byId('dip-earlier') as HTMLDetailsElement;
  earlier.hidden = records.length < 2;
  earlier.querySelector('summary')!.textContent = 'Earlier exchanges (' + Math.max(0,records.length-1) + ')';
  const list = earlier.querySelector('ol')!;
  const fillEarlier = () => {
    if (!earlier.open) return;
    list.replaceChildren(...records.slice(1).map(entry => {
      const row = document.createElement('li'); row.append(...exchange(entry)); return row;
    }));
  };
  list.replaceChildren();
  earlier.ontoggle = fillEarlier;
  fillEarlier();
  byId('dip-ledger-title').querySelector('span')!.textContent = 'Court record · ' + nation;
  byId('dip-ledger-empty').hidden = !!(rows.length || records.length);
  byId('dip-ledger-empty').textContent = 'No agreements or exchanges with ' + nation + ' yet.';
}
