import { CIVS_BY_ID, RESOURCE_LIST, RESOURCES_BY_ID } from '@meridian/content';
import { assessDeal, availableResource, TRADE_DURATION, type Civilization, type DealSide, type DealTerms, type GameState, type ResourceId } from '@meridian/sim-core';
import { entries } from './codexEntries.js';
import { codexBook } from './codexLinks.js';

export function describeSide(side: DealSide) {
  const items = side.resources.map(id => RESOURCES_BY_ID[id]!.name);
  if (side.gold) items.unshift(side.gold + ' gold');
  return new Intl.ListFormat('en').format(items);
}

export function renderDealTable(state: GameState, human: Civilization, rival: Civilization, war: boolean, sign: (terms: DealTerms) => void) {
  const form = document.querySelector<HTMLFormElement>('#dip-form')!;
  const note = document.getElementById('dip-trade-note')!;
  form.hidden = war;
  note.textContent = war ? 'Make peace to reopen the negotiating table.' :
    'Gold changes hands now. Each selected resource supplies one copy for ' + TRADE_DURATION + ' turns.';
  if (war) return;
  function column(id: string, heading: string, owner: Civilization) {
    const field = form.querySelector<HTMLFieldSetElement>(id)!;
    const legend = document.createElement('legend');
    legend.textContent = heading;
    const label = document.createElement('label'), gold = document.createElement('input');
    label.className = 'dip-gold';
    gold.type = 'number';
    gold.id = field.id + '-gold';
    gold.inputMode = 'numeric';
    gold.min = '0';
    gold.step = '1';
    gold.max = String(Math.floor(owner.gold));
    gold.value = '0';
    gold.setAttribute('aria-label', heading + ' in gold');
    const treasury = document.createElement('small');
    treasury.textContent = owner.gold + ' available';
    label.append('Gold', gold, treasury);
    field.replaceChildren(legend, label);
    const checks = new Map<ResourceId, HTMLInputElement>();
    for (const res of RESOURCE_LIST) {
      if (res.category === 'bonus') continue;
      const amount = availableResource(state, owner.id, res.id, false);
      if (amount < 1) continue;
      const line = document.createElement('label'), check = document.createElement('input'), img = document.createElement('img');
      line.className = 'dip-good';
      check.type = 'checkbox';
      check.setAttribute('aria-label', heading + ' ' + res.name);
      img.src = entries.get('resources/' + res.id)!.image!;
      img.alt = '';
      const copies = document.createElement('small');
      copies.textContent = '×' + amount;
      line.append(check, img, res.name, copies);
      const row = document.createElement('div');
      row.className = 'dip-resource-row';
      row.append(line, codexBook('resources/' + res.id));
      field.append(row);
      checks.set(res.id, check);
    }
    if (!checks.size) {
      const empty = document.createElement('small');
      empty.className = 'dip-no-goods';
      empty.textContent = 'No resources to export';
      field.append(empty);
    }
    return { gold, read: (): DealSide => ({
      gold: gold.value === '' && !gold.validity.badInput ? 0 : gold.valueAsNumber,
      resources: [...checks].filter(([, check]) => check.checked).map(([resource]) => resource),
    }) };
  }
  const give = column('#dip-give', 'You offer', human);
  const ask = column('#dip-ask', CIVS_BY_ID[rival.templateId]!.name + ' offers', rival);
  const verdict = form.querySelector<HTMLElement>('#dip-offer')!;
  const submit = form.querySelector<HTMLButtonElement>('#dip-trade')!;
  const counter = form.querySelector<HTMLButtonElement>('#dip-counter')!;
  const terms = () => ({ offer: give.read(), request: ask.read() });
  function review() {
    const draft = terms();
    const result = assessDeal(state, human.id, rival.id, draft);
    submit.disabled = !result.accepted;
    const gift = !draft.request.gold && !draft.request.resources.length;
    submit.textContent = result.accepted && gift ? 'Send gift' : 'Propose deal';
    const net = draft.offer.gold - draft.request.gold + result.shortfall;
    const balanced = { offer: { ...draft.offer, gold: Math.max(0, net) }, request: { ...draft.request, gold: Math.max(0, -net) } };
    const canCounter = result.shortfall > 0 && (balanced.request.gold > 0 || balanced.request.resources.length > 0) &&
      assessDeal(state, human.id, rival.id, balanced).accepted;
    counter.hidden = !canCounter;
    counter.textContent = 'Use counteroffer';
    let feedback = result.reason;
    if (result.shortfall) feedback += canCounter
      ? ' They would agree if ' + (net > 0 ? 'you paid ' + net + ' gold.' : net < 0 ? 'they paid ' + -net + ' gold.' : 'the goods traded hands without gold.')
      : ' Reduce your request or offer more goods.';
    verdict.textContent = feedback;
    counter.onclick = () => {
      give.gold.value = String(balanced.offer.gold);
      ask.gold.value = String(balanced.request.gold);
      review();
      submit.focus();
    };
  }
  form.oninput = review;
  form.onsubmit = e => {
    e.preventDefault();
    if (!submit.disabled) sign(terms());
  };
  review();
}
