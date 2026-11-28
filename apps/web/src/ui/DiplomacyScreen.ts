import { CIVS_BY_ID, RESOURCES_BY_ID } from '@meridian/content';
import {
  isEliminated, relation, relationshipFactors, TRADE_DURATION,
  type Civilization, type GameCommand, type GameState, type SimEvent,
} from '@meridian/sim-core';
import { describeSide, renderDealTable } from './dealTable.js';
import { eras } from './codexEntries.js';
import { treatyLabels } from './unitAllegiance.js';
import './diplomacy.css';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const signed = (n: number) => n > 0 ? '+' + n : String(n);
const portrait = (civ: Civilization) => '/assets/diplomacy/' + civ.templateId + '.webp';

export class DiplomacyScreen {
  private readonly dialog = byId<HTMLDialogElement>('diplomacy');
  private selected = '';
  private lastState?: GameState;

  constructor(private readonly state: () => GameState, private readonly dispatch: (cmd: GameCommand) => SimEvent[] | undefined) {
    byId('dip-close').onclick = () => this.dialog.close();
    this.dialog.onclick = e => { if (e.target === this.dialog) this.dialog.close(); };
    this.dialog.onclose = () => {
      const toggle = byId('btn-diplomacy');
      toggle.setAttribute('aria-expanded', 'false');
      (toggle.getClientRects().length ? toggle : byId('btn-actions')).focus();
    };
    byId('dip-cancel').onclick = () => {
      this.reviewWar(false);
      byId('dip-war').focus();
    };
    byId('dip-war').onclick = () => {
      this.reviewWar(true);
      byId('dip-cancel').focus();
    };
  }

  open(id = this.selected) {
    this.dialog.showModal();
    byId('btn-diplomacy').setAttribute('aria-expanded', 'true');
    this.showCourt(id);
    byId('dip-close').focus({ preventScroll: true });
    this.dialog.querySelector('.dip-book')!.scrollTop = 0;
  }

  private showCourt(id: string) {
    this.selected = id;
    this.lastState = undefined;
    byId('dip-receipt').textContent = '';
    byId<HTMLDetailsElement>('dip-relations').open = false;
    this.reviewWar(false);
    this.render();
  }

  private reviewWar(open: boolean) {
    byId('dip-war-review').hidden = !open;
    byId('dip-war').setAttribute('aria-expanded', String(open));
  }

  private issue(cmd: GameCommand, message: string, focusId: string) {
    const events = this.dispatch(cmd);
    const rejection = events?.find(e => e.type === 'COMMAND_REJECTED');
    byId('dip-receipt').textContent = rejection?.reason ??
      (events?.some(e => e.type === 'DIPLOMACY_CHANGED') ? message : 'Wait for your turn to issue this order.');
    const next = byId<HTMLButtonElement>(focusId);
    (next.disabled || !next.getClientRects().length ? byId('dip-close') : next).focus({ preventScroll: true });
  }

  render() {
    const state = this.state();
    if (!this.dialog.open || state === this.lastState) return;
    this.lastState = state;
    const human = state.civs.find(c => c.isHuman)!;
    const met = state.civs.filter(c => c.id !== human.id && c.templateId !== 'barbarians' && !isEliminated(state, c) && relation(state, human.id, c.id).met);
    const rival = met.find(c => c.id === this.selected) ?? met[0];
    byId('dip-content').hidden = !rival;
    byId('dip-empty').hidden = !!rival;
    byId('dip-date').textContent = eras[human.era - 1] + ' · Turn ' + state.turn;
    if (!rival) {
      this.selected = '';
      byId('dip-contacts').replaceChildren();
      byId('dip-portrait').removeAttribute('src');
      return;
    }
    this.selected = rival.id;
    const nav = byId('dip-contacts');
    nav.replaceChildren(...met.map(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.court = c.id;
      btn.setAttribute('aria-pressed', String(c.id === rival.id));
      const img = document.createElement('img');
      img.src = portrait(c);
      img.alt = '';
      const name = document.createElement('strong'), status = document.createElement('small');
      name.textContent = CIVS_BY_ID[c.templateId]!.name;
      status.textContent = treatyLabels[relation(state, human.id, c.id).status];
      const copy = document.createElement('span');
      copy.append(name, status);
      btn.append(img, copy);
      btn.onclick = () => {
        this.showCourt(c.id);
        nav.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
      };
      return btn;
    }));
    const def = CIVS_BY_ID[rival.templateId]!;
    const pair = relation(state, human.id, rival.id);
    const deals = pair.deals.filter(d => d.expires > state.turn);
    const war = pair.status === 'war';
    const parties = { civId: human.id, targetCivId: rival.id };
    byId<HTMLImageElement>('dip-portrait').src = portrait(rival);
    byId('dip-nation').textContent = def.name;
    byId('dip-leader').textContent = def.leader;
    byId('dip-style').textContent = def.personality.style + ' · ' + eras[rival.era - 1] + ' era';
    byId('dip-trait').querySelector('b')!.textContent = def.alwaysOnTrait.name;
    byId('dip-trait').querySelector('span')!.textContent = def.alwaysOnTrait.description;
    byId('dip-status').textContent = treatyLabels[pair.status];
    byId('dip-status').dataset.status = pair.status;
    const factors = relationshipFactors(state, rival.id, human.id);
    const score = Object.values(factors).reduce((sum, n) => sum + n, 0);
    const mood = score > 0 ? 'Favorable' : score < 0 ? 'Unfavorable' : 'Neutral';
    const reasons: Record<keyof typeof factors, string> = {
      'Base Personality': def.leader + (factors['Base Personality'] > 0 ? ' is inclined to cooperate.' : ' is wary of foreign powers.'),
      'Close Borders Tension': 'Your borders compete for ' + pair.contested + ' tiles.',
      'Active Trade': 'Your courts maintain an active supply agreement.',
      'Recent Gift': 'Your gift is remembered for ' + ((pair.giftTurns?.[human.id] ?? state.turn) + TRADE_DURATION - state.turn) + ' more turns.',
      'Military Strength': 'Your army has less than half their fighting strength.',
      'Peace Treaty / Shared War': pair.status === 'alliance' ? 'Your civilizations are allies.' : pair.treaty ? 'You have signed a peace treaty.' : 'You share an enemy.',
      'Victory Threat': 'Your progress toward victory worries this court.',
      'Past War': 'Your civilizations have been at war. The grievance fades over time.',
    };
    const active = (Object.keys(reasons) as (keyof typeof factors)[]).filter(key => factors[key])
      .sort((a, b) => Math.abs(factors[b]) - Math.abs(factors[a]) ||
        Number(a === 'Base Personality') - Number(b === 'Base Personality'));
    byId('dip-viewpoint').textContent = active.length ? reasons[active[0]!] : def.leader + ' has no strong feelings about your civilization yet.';
    byId('dip-score').textContent = mood + ' (' + signed(score) + ')';
    byId('dip-factors').replaceChildren(...active.flatMap(label => {
      const key = document.createElement('dt'), amount = document.createElement('dd');
      key.textContent = reasons[label];
      amount.textContent = signed(factors[label]);
      return [key, amount];
    }));
    if (!active.length) byId('dip-factors').textContent = 'No active relationship modifiers.';
    const treaty = byId<HTMLButtonElement>('dip-treaty-action');
    treaty.hidden = pair.status === 'alliance';
    treaty.disabled = !war && !deals.length;
    treaty.textContent = war ? 'Propose peace' : 'Offer alliance';
    treaty.onclick = () => this.issue({ ...parties, type: war ? 'OFFER_PEACE' : 'OFFER_ALLIANCE' },
      war ? 'Peace agreed with ' + def.name + '.' : 'Alliance formed with ' + def.name + '.', 'dip-war');
    byId('dip-treaty-note').textContent = war ? 'Peace ends hostilities and reopens trade.' :
      pair.status === 'alliance' ? 'Your civilizations are bound by an alliance.' :
      deals.length ? 'Your active trade agreement makes an alliance possible.' : 'Sign a resource trade to unlock an alliance.';
    byId('dip-war').hidden = war;
    if (war) this.reviewWar(false);
    byId('dip-war-terms').textContent = 'Declare war on ' + def.name + '? ' +
      (pair.status === 'alliance' ? 'This breaks your alliance. ' : '') +
      (deals.length ? 'All ' + (deals.length === 1 ? 'trade with this court ends' : deals.length + ' trade agreements end') + ' immediately.' : 'Your units may attack each other immediately.');
    byId('dip-confirm').onclick = () => {
      this.reviewWar(false);
      this.issue({ ...parties, type: 'DECLARE_WAR' }, 'War declared on ' + def.name + '.', 'dip-treaty-action');
    };
    byId('dip-agreements').hidden = !deals.length;
    byId('dip-deals').replaceChildren(...deals.map(d => {
      const row = document.createElement('li'), name = document.createElement('strong'), duration = document.createElement('span');
      const buying = d.buyer === human.id, turns = d.expires - state.turn;
      name.textContent = (buying ? 'Importing ' : 'Exporting ') + RESOURCES_BY_ID[d.resource]!.name;
      duration.textContent = (d.gold ? d.gold + ' gold ' + (buying ? 'paid' : 'received') + ' · ' : '') + turns + (turns === 1 ? ' turn left' : ' turns left') + ' · Ends turn ' + d.expires;
      row.append(name, duration);
      return row;
    }));
    renderDealTable(state, human, rival, war, terms => {
      const offered = describeSide(terms.offer), requested = describeSide(terms.request);
      const message = requested ? 'Agreement signed. You give ' + offered + ' and receive ' + requested + '.' :
        'You gave ' + def.name + ' ' + offered + '.';
      this.issue({ ...parties, type: 'TRADE_DEAL', ...terms }, message, 'dip-receipt');
    });
  }
}
