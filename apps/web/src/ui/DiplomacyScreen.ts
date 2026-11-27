import { CIVS_BY_ID, RESOURCE_LIST, RESOURCES_BY_ID } from '@meridian/content';
import {
  availableResource, isEliminated, relation, relationshipFactors, TRADE_DURATION,
  type Civilization, type GameCommand, type GameState, type SimEvent,
} from '@meridian/sim-core';
import type { CartographyDropdown, Choice } from './CartographyDropdown.js';
import { eras } from './codexEntries.js';
import { treatyLabels } from './unitAllegiance.js';
import './diplomacy.css';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const signed = (n: number) => n > 0 ? '+' + n : String(n);
const portrait = (civ: Civilization) => '/assets/diplomacy/' + civ.templateId + '.webp';

export class DiplomacyScreen {
  private readonly dialog = byId<HTMLDialogElement>('diplomacy');
  private readonly offers = byId<CartographyDropdown>('dip-resource');
  private readonly price = byId<HTMLInputElement>('trade-price');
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
    byId('dip-viewpoint').textContent = def.leader + '’s view of your civilization';
    const factors = relationshipFactors(state, rival.id, human.id);
    byId('dip-score').textContent = signed(Object.values(factors).reduce((sum, n) => sum + n, 0));
    byId('dip-factors').replaceChildren(...Object.entries(factors).flatMap(([label, value]) => {
      const key = document.createElement('dt'), amount = document.createElement('dd');
      key.textContent = label;
      amount.textContent = signed(value);
      return [key, amount];
    }));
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
      duration.textContent = d.gold + ' gold ' + (buying ? 'paid' : 'received') + ' · ' + turns + (turns === 1 ? ' turn left' : ' turns left') + ' · Ends turn ' + d.expires;
      row.append(name, duration);
      return row;
    }));
    const choices: Choice[] = [];
    if (!war) for (const res of RESOURCE_LIST.filter(r => r.category !== 'bonus')) {
      for (const buy of [true, false]) {
        const seller = buy ? rival : human, buyer = buy ? human : rival;
        if (buyer.gold >= 1 && availableResource(state, seller.id, res.id, false) >= 1)
          choices.push([(buy ? 'buy/' : 'sell/') + res.id, (buy ? 'Buy ' : 'Sell ') + res.name]);
      }
    }
    const form = byId<HTMLFormElement>('dip-form');
    form.hidden = !choices.length;
    byId('dip-trade-note').textContent = war ? 'Trade is suspended while you are at war.' : choices.length ?
      '' : 'Trade needs an available luxury or strategic resource and a buyer with gold.';
    if (!choices.length) return;
    this.offers.configure('Trade resource', choices);
    const terms = () => {
      const [side, id] = this.offers.value.split('/');
      const buy = side === 'buy';
      const resource = RESOURCE_LIST.find(r => r.id === id)!;
      const payer = buy ? human : rival;
      this.price.max = String(payer.gold);
      byId('dip-trade-note').textContent = buy ? 'Your treasury · ' + human.gold + ' gold' : def.name + '’s treasury · ' + rival.gold + ' gold';
      byId('dip-offer').textContent = this.price.validity.valid
        ? (buy ? 'You pay ' : def.name + ' pays ') + this.price.valueAsNumber + ' gold now. ' +
          (buy ? def.name + ' supplies ' : 'You supply ') + resource.name + ' for ' + TRADE_DURATION + ' turns.'
        : 'Enter a whole price from 1 to ' + payer.gold + ' gold.';
      return { buy, resource: resource.id };
    };
    const updatePrice = () => {
      const payer = this.offers.value.startsWith('buy/') ? human : rival;
      this.price.value = String(Math.min(payer.gold, Math.max(1, this.price.valueAsNumber || 1)));
      this.price.dispatchEvent(new Event('input', { bubbles: true }));
    };
    this.offers.onchange = updatePrice;
    this.price.oninput = terms;
    this.price.value = '5';
    updatePrice();
    form.onsubmit = e => {
      e.preventDefault();
      const offer = terms();
      this.issue({ ...parties, type: 'TRADE_DEAL', ...offer, gold: this.price.valueAsNumber }, 'Trade agreement signed with ' + def.name + '.', 'dip-trade');
    };
  }
}
