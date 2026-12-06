import type { GameState } from '@meridian/sim-core';
import { cityPlans, inTurns, orderName, type CityPage } from './cityPlanning.js';
import { programReward } from './cityPrograms.js';
import { holdingText, resourceLedger } from './resourceGuide.js';
import './cityOverview.css';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export class CityOverview {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#city-overview')!;
  private previous?:GameState;

  constructor(private state:() => GameState, private visit:(cityId:string, page:CityPage) => void) {
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => this.dialog.close();
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.previous = undefined;
      document.getElementById('overview-cities')!.replaceChildren();
      document.getElementById('overview-position')!.textContent = '';
      if (document.activeElement === document.body && !document.querySelector('dialog[open]'))
        document.getElementById('btn-city-overview')?.focus({preventScroll:true});
    });
  }

  open() {
    if (!this.dialog.open) this.dialog.showModal();
    this.previous = undefined;
    this.render();
    this.dialog.querySelector('.folio-body')!.scrollTop = 0;
  }

  render() {
    const state = this.state();
    if (!this.dialog.open || state === this.previous) return;
    this.previous = state;
    const plans = cityPlans(state);
    const needed = plans.filter(row => row.priority < 3).length;
    document.getElementById('overview-position')!.textContent = 'Turn ' + state.turn + ' · ' +
      plans.length + (plans.length === 1 ? ' city' : ' cities') + (needed ? ' · ' + needed + ' need' + (needed === 1 ? 's' : '') + ' attention' : '');
    document.getElementById('overview-order')!.textContent = plans.length
      ? 'Cities needing attention come first, then the nearest payoff at current rates.' : 'Found a city with a settler to choose its first project.';
    document.getElementById('overview-columns')!.hidden = !plans.length;
    const list = document.getElementById('overview-cities')!;
    const focus = this.dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.overviewKey : undefined;
    list.replaceChildren(...plans.map(({city,project,items,output}) => {
      const row = element('li');
      row.dataset.city = city.id;
      const identity = element('div');
      identity.className = 'overview-identity';
      identity.append(element('h3',city.name), element('small',(city.isCapital ? 'Capital · ' : '') + 'Population ' + city.population),
        element('small',output + ' production per turn'));
      const link = (page:CityPage, label:string, key:string) => {
        const button = element('button',label);
        button.type = 'button';
        button.className = 'overview-link';
        button.dataset.overviewKey = city.id + '-' + key;
        button.setAttribute('aria-label',label + ' in ' + city.name);
        button.onclick = () => {
          const current = this.state();
          if (!current.civs.some(c => c.isHuman && current.cities[city.id]?.ownerCivId === c.id)) { this.render(); return; }
          this.dialog.close();
          this.visit(city.id,page);
        };
        return button;
      };
      const work = element('div');
      work.className = 'overview-production';
      const production = link('production',project.label,'production');
      if (project.needsOrder) production.classList.add('overview-attention');
      const reward = city.productionQueue[0] && programReward(city.productionQueue[0].id);
      const estimate = project.turns === null ? project.detail : [inTurns(project.turns),reward].filter(Boolean).join(' · ');
      work.append(production,element('small',estimate));
      if (city.productionQueue.length > 1)
        work.append(element('small','Then ' + orderName(city.productionQueue[1]!) +
          (city.productionQueue.length > 2 ? ' · +' + (city.productionQueue.length-2) + ' queued' : '')));
      const outlook = element('ul');
      outlook.className = 'overview-outlook';
      for (const [index,item] of items.entries()) {
        const entry = element('li');
        const button = link(item.page,item.label + (item.turns === undefined ? '' : ' · ' + inTurns(item.turns).toLowerCase()),item.page + index);
        if (item.urgent) button.classList.add('overview-attention');
        entry.append(button);
        outlook.append(entry);
      }
      row.append(identity,work,outlook);
      return row;
    }));
    this.renderResources(state);
    if (focus) (list.querySelector<HTMLElement>('[data-overview-key="' + CSS.escape(focus) + '"]') ??
      this.dialog.querySelector<HTMLButtonElement>('[data-close]'))?.focus({preventScroll:true});
  }

  /** What the empire holds, what each copy does, the spares it can trade and what it still lacks. */
  private renderResources(state:GameState) {
    const player = state.civs.find(c => c.isHuman);
    const section = document.getElementById('overview-resources')!;
    section.hidden = !player;
    if (!player) return;
    const ledger = resourceLedger(state,player.id);
    const rows = ledger.held.map(h => {
      const row = element('li');
      row.dataset.resource = h.id;
      const name = element('strong',h.name);
      row.append(name,element('span',' · ' + h.effect + ' · ' + holdingText(h)));
      if (h.spare) row.classList.add('overview-spare');
      return row;
    });
    if (!rows.length) rows.push(element('li','No luxury or strategic resource is connected yet. A deposit inside your borders that a city can reach supplies one copy.'));
    document.getElementById('overview-resource-list')!.replaceChildren(...rows);
    const missing:string[] = [];
    if (ledger.missingLuxuries.length)
      missing.push('Luxuries you lack, each +1 happiness cap in every city: ' + ledger.missingLuxuries.join(', ') + '.');
    for (const b of ledger.blocked) missing.push('Without ' + b.name + ' you cannot train ' + b.units.join(', ') + '.');
    document.getElementById('overview-resource-missing')!.textContent = missing.join(' ');
  }
}
