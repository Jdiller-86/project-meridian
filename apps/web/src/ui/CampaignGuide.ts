import { TECHS_BY_ID } from '@meridian/content';
import { orderName } from './cityPlanning.js';
import { getProductionItemCost, isEliminated, researchCost, type GameState, type SimEvent } from '@meridian/sim-core';
import { awaitsOrders, foundingSettler, nextReadyUnit } from './unitSelection.js';
import { paths } from './victoryPaths.js';
import { codexLink } from './codexLinks.js';
import './campaignGuide.css';

const lessons = {
  capital: ['Found your capital', 'Found City settles this square. You can also move your settler first.'],
  relocate: ['Find open land', 'Choose Move and take the settler to another tile. Its site survey updates when it arrives.'],
  results: ['What your orders produced', ''],
  next: ['Choose your next move', 'Open your capital to review its queue and worked plots. When a unit is ready, you can send it out to explore.'],
  orders: ['Choose your next order', 'Pick any open order. You can return to the map and decide later.'],
  research: ['Choose a discovery', 'View details opens the Codex. Choose Start research to begin, or select an advisor portrait for advice.'],
  production: ['Give the workshop an order', 'Choose Queue beside a project. Buy beside a unit recruits it immediately for gold while the workshop keeps building. A Temple earns culture and an insight into Code of Laws.'],
  workers: ['Work a plot', 'Select a plot to pin a citizen there. Its yields go to this city each turn.'],
  growth: ['Improve a tile', 'Preview a numbered plot, then choose Build. A Farm on connected Spices gives you a second copy to trade, even if the plot is unworked.'],
  holdings: ['Read your city survey', 'Check the city’s buildings and wonders here. The survey lists the resources it connects to your empire.'],
  trade: ['Send a caravan', 'After Currency, outfit a caravan here, then choose a reachable city. A domestic route brings food home. Foreign trade pays gold. The wagon lays roads as it travels.'],
  rail: ['Commission a railway', 'Send a caravan to pave a route. With Railroads and Coal, choose Commission railway beside its destination. Crews lay one tile per turn for 8 gold. Troops can travel six connected rail tiles per movement point.'],
  loyalty: ['Read the border survey', 'Match the letters on the survey to nearby cities. Choose Show claims on map to see which neighbor is pressing on your border.'],
  earthworks: ['Survey an earthwork', 'Select an eligible hill or mountain to preview the new terrain and gold price. Funding the work permanently reshapes the plot and clears its existing improvement.'],
  government: ['Weigh the trade-offs', 'Compare what each form adds and costs per city each turn. Adopt one now, or choose Decide later and return through Government in the research tree.'],
  upgrades: ['Review your forces', 'Check each unit’s price and requirements. Bring troops home with movement left to upgrade them. You can revisit this list through Unit upgrades on the map.'],
  rally: ['Gather your forces', 'Mark the units you want, then choose a destination on the map. Each takes its own route. Choosing a foreign city gathers troops nearby for separate attack orders.'],
  espionage: ['Plan a spy mission', 'After Writing, choose a known city and compare the fee, odds and effect before committing. An attempt puts that city on alert. Friends and allies are protected.'],
  units: ['Give a field order', 'Only one military unit can occupy an open-field tile (cities can hold multiple garrisons, and civilians like Settlers can share a tile). Move onto an adjacent ready friendly unit to swap places, or choose Attack / Shoot for enemies.'],
  destination: ['Choose a destination', 'Blue tiles are reachable this turn; gold tiles swap places with an adjacent ready friendly unit. Choose a farther tile to queue a march.'],
  turn: ['End your turn', 'End Turn puts your cities to work and lets the other civilizations act.'],
  combat: ['Check the odds', 'Point to an enemy to see how its terrain affects each side. The odds stay here while a target is in range.'],
  diplomacy: ['Meet a foreign court', 'The Court record shows what this leader has agreed to. Open Relationship to see what shapes their opinion of you.'],
  council: ['Consult an advisor', 'Select a portrait to read that advisor’s proposal. You decide whether to issue the order.'],
  victory: ['Choose a victory path', 'Select a path to see its win conditions and current goal. Choose Pin to map to follow that goal as you play.'],
  history: ['Revisit an event', 'Choose a civilization to filter its reports, or choose All events to read the full chronicle.'],
  map: ['Read a map tile', 'The tile readout shows terrain, yields and any forces on the square you inspect.'],
} as const;
type Lesson = keyof typeof lessons;
const reading: Record<Lesson, string> = {
  capital:'growth', relocate:'growth', results:'production', next:'movement', orders:'turns', research:'research', production:'production', workers:'growth', growth:'growth',
  holdings:'roads', trade:'roads', rail:'roads', loyalty:'borders', earthworks:'growth', government:'research', upgrades:'combat',
  rally:'groups', espionage:'diplomacy', units:'movement', destination:'movement', turn:'turns', combat:'combat',
  diplomacy:'diplomacy', council:'turns', victory:'victory', history:'turns', map:'movement',
};
const oldOrder: Lesson[] = ['map','capital','research','production','workers','holdings','units','turn','combat','diplomacy','council','victory','history'];
const byId = (id: string) => document.getElementById(id)!;
const tip = (key: Lesson, targets: string, before?: string) => ({key, targets, before});

export class CampaignGuide {
  private enabled = false;
  firstCampaign = false;
  private seen = new Set<Lesson>();
  private located = new Set<Lesson>();
  private current?: Lesson;
  private inspection?: 'map' | 'combat';
  private marked: HTMLElement[] = [];
  private frame = 0;
  private readonly panel = byId('campaign-guide');
  private readonly locate = document.createElement('button');
  get progress() {
    if (!this.enabled && !this.firstCampaign) return;
    return (this.enabled ? '' : 'off:') + (this.firstCampaign ? 'first:' : 'field:') + [...this.seen].join(',');
  }

  constructor(private readonly state: () => GameState, private readonly selected: () => string | null,
    private readonly markMap: (show: boolean) => void, private readonly tileBounds: () => DOMRect | undefined,
    private readonly locateTile: () => void, private readonly save: () => void, startTour: () => Promise<void>) {
    const routes = byId('guide-victories');
    for (const {name, objective} of Object.values(paths)) {
      const term = document.createElement('dt'), description = document.createElement('dd');
      term.textContent = name;
      description.textContent = objective;
      routes.append(term, description);
    }
    this.locate.type = 'button';
    this.locate.id = 'guide-locate';
    this.locate.className = 'hud-btn hud-btn-primary';
    this.locate.textContent = 'Show me';
    this.locate.onclick = () => {
      if (!this.current) return;
      this.located.add(this.current);
      this.render();
      if (this.current === 'destination' && this.tileBounds()) {
        this.locateTile();
        return;
      }
      const target = this.marked[0];
      if (target) {
        target.scrollIntoView({block:'nearest', inline:'nearest'});
        if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1;
        target.focus({preventScroll:true});
      }
    };
    byId('guide-skip').onclick = () => {
      if (this.current) this.seen.add(this.current);
      const dismissingInspection = this.inspection && this.inspection === this.current;
      const target = dismissingInspection
        ? document.querySelector<HTMLElement>('#app canvas') : this.marked[0];
      if (dismissingInspection) this.inspection = undefined;
      this.render();
      target?.focus({preventScroll: true});
      this.save();
    };
    byId('settings-guide').hidden = false;
    byId('settings-guide').onclick = () => {
      (byId('settings') as HTMLDialogElement).close();
      this.enabled = !this.enabled;
      this.render();
      this.save();
    };
    byId('settings-tour').hidden = false;
    byId('settings-tour').onclick = async () => {
      (byId('settings') as HTMLDialogElement).close();
      await startTour();
      const button = byId('btn-settings');
      (button.getClientRects().length ? button : byId('btn-actions')).focus({preventScroll:true});
    };
    byId('guide-tour').onclick = async () => {
      await startTour();
      byId('btn-found-city').focus({preventScroll:true});
    };
    const observer = new MutationObserver(() => this.schedule());
    for (const dialog of document.querySelectorAll('dialog')) observer.observe(dialog, {attributes:true, attributeFilter:['open']});
    for (const id of ['production-page','citizens-page','trade-page','loyalty-page','holdings-page','growth-preview','growth-plan','city-growth','turn-decisions','map-orders'])
      observer.observe(byId(id), {attributes:true, attributeFilter:['hidden','open']});
    observer.observe(byId('combat-preview'), {attributes:true, attributeFilter:['data-inspecting','class']});
    observer.observe(byId('hud'), {attributes:true, attributeFilter:['inert','aria-busy']});
    observer.observe(byId('tile-readout'), {attributes:true, attributeFilter:['data-empty']});
    document.addEventListener('click', event => {
      if (!this.enabled || !(event.target instanceof Element)) return;
      if (this.current && event.target.closest('[data-guide-target]')) this.located.add(this.current);
      if (event.target.closest('#decision-list button')) this.seen.add('orders');
      if (event.target.closest('#dip-relations summary')) this.seen.add('diplomacy');
      if (event.target.closest('#council-offices button')) this.seen.add('council');
      if (event.target.closest('#victory-close')) this.seen.add('victory');
      this.schedule();
    }, true);
    document.addEventListener('close', event => {
      if (!this.enabled) return;
      if (event.target === byId('event-history')) this.seen.add('history');
      if (event.target === byId('city-modal') && this.current === 'holdings') this.seen.add('holdings');
    }, true);
    document.addEventListener('toggle', () => this.schedule(), true);
    window.addEventListener('resize', () => this.schedule());
  }

  schedule() {
    if (!this.enabled || this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); });
  }

  resetInspection() {
    this.inspection = undefined;
    this.schedule();
  }

  async welcome() {
    const dialog = byId('guide-invitation') as HTMLDialogElement;
    const state = this.state();
    byId('guide-first-turn').textContent = foundingSettler(state)
      ? 'Choose Found City to settle here, or move your settler to another plot. Then choose production and research.' +
        (state.campaignOptions?.startingForces === 'Escorted' ? ' Your warrior can explore or guard the capital.' : '')
      : 'Your capital is already settled. Choose what it should build and pick a discovery to research. Send a warrior to explore, then choose End Turn when you’re ready.';
    dialog.querySelector('details[open]')?.removeAttribute('open');
    dialog.returnValue = '';
    dialog.showModal();
    dialog.querySelector('.guide-pages')!.scrollTop = 0;
    await new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), {once:true}));
    return dialog.returnValue === 'guided';
  }

  restore(saved?: string) {
    this.inspection = undefined;
    this.located.clear();
    const off = saved?.startsWith('off:');
    if (off) saved = saved!.slice(4);
    const old = oldOrder.indexOf(saved as Lesson);
    this.firstCampaign = !!saved?.startsWith('first:');
    const field = this.firstCampaign || !!saved?.startsWith('field:');
    this.enabled = !off && (field || old >= 0);
    this.seen = new Set(field
      ? saved!.slice(6).split(',').filter((k): k is Lesson => Object.hasOwn(lessons,k))
      : old >= 0 ? oldOrder.slice(0,old) : []);
    this.render();
  }

  observe(events: SimEvent[]) {
    if (!this.enabled) return;
    if (events.length) this.inspection = undefined;
    const state = this.state(), human = state.civs.find(c => c.isHuman)!;
    for (const e of events) {
      if ('cityId' in e && state.cities[e.cityId]?.ownerCivId === human.id) {
        if (e.type === 'CITY_FOUNDED') this.seen.add('capital');
        if (e.type === 'PRODUCTION_SET' || (e.type === 'QUEUE_CHANGED' && state.cities[e.cityId]!.productionQueue.length)) this.seen.add('production');
        if (e.type === 'WORK_TILE_CHANGED') this.seen.add('workers');
        if (e.type === 'TILE_TERRAFORMED') this.seen.add('earthworks');
        if (e.type === 'RAILWAY_WORK' && e.status === 'commissioned') { this.seen.add('rail'); this.seen.add('trade'); }
        if (e.type === 'CARAVAN_ROUTE' && e.status === 'departed') this.seen.add('trade');
        if (e.type === 'TILE_IMPROVED') this.seen.add('growth');
      }
      if (e.type === 'SPY_RESOLVED' && e.civId === human.id) this.seen.add('espionage');
      if (e.type === 'GOVERNMENT_ADOPTED' && e.civId === human.id) this.seen.add('government');
      if (e.type === 'RALLY_ORDERED' && [...e.moving,...e.arrived].some(id => state.units[id]?.ownerCivId === human.id)) this.seen.add('rally');
      if (e.type === 'TECH_SELECTED' && e.civId === human.id) this.seen.add('research');
      if (e.type === 'TURN_ENDED' && e.civId === human.id) this.seen.add('turn');
      if ('unitId' in e && state.units[e.unitId]?.ownerCivId === human.id) {
        if (e.type === 'UNIT_UPGRADED') this.seen.add('upgrades');
        if (e.type === 'UNIT_MOVED') this.seen.add('destination');
        if (e.type === 'UNIT_MOVED' || e.type === 'UNIT_FORTIFIED' || e.type === 'UNIT_REST_CHANGED' || e.type === 'UNIT_SKIPPED') this.seen.add('units');
      }
    }
    this.schedule();
  }

  private context(dialog?: string) {
    const state = this.state(), opening = this.firstCampaign && state.turn <= 3;
    const settled = opening && state.turn >= 2 && Object.values(state.cities).some(city =>
      city.ownerCivId === state.civs[state.activeCivIndex]?.id && city.isCapital);
    const milestone = settled ? (state.turn === 2 ? 'results' : 'next') : undefined;
    const step = milestone && !this.seen.has(milestone) ? milestone : undefined;
    switch (dialog) {
      case 'turn-decisions': return tip(step ?? 'orders','#decision-list button','#decision-list');
      case 'tech-modal': return tip('research','.tech-card.available .tech-choice','.tree-scroll');
      case 'city-modal':
        if (!byId('trade-page').hidden) {
          if (document.getElementById('city-rail-office') && !this.seen.has('rail'))
            return tip('rail',document.querySelector('#city-caravans [data-city-action^="rail-"]:enabled')
              ? '#city-caravans [data-city-action^="rail-"]:enabled' : '#city-rail-office','#city-caravans');
          return tip('trade','#city-caravans','#city-caravans');
        }
        if (!byId('loyalty-page').hidden) return tip('loyalty','#loyalty-locate','#loyalty-chart');
        if (!byId('holdings-page').hidden) return tip('holdings','#city-survey','#city-survey');
        if (!byId('citizens-page').hidden) {
          if (!byId('growth-plan').hidden && byId('city-earthworks').getAttribute('aria-pressed') === 'true') {
            if (!byId('growth-preview').hidden) return tip('earthworks','[data-city-action="fund-earthworks"]','#growth-preview');
            return tip('earthworks','#city-territory button:enabled','#growth-plan');
          }
          if (!byId('growth-preview').hidden) return tip('growth','[data-city-action="build-improvement"]','#growth-preview');
          if (!byId('growth-plan').hidden) return tip('growth','#growth-advice button, #city-territory button:enabled','#growth-plan');
          return tip('workers','#city-territory button:enabled','#city-territory');
        }
        return tip('production','#city-build-list [data-city-action^="add-"]:enabled','#city-build-list');
      case 'government-choice': return tip('government','.government-options button','.government-options');
      case 'era-dispatch': return tip('upgrades','#era-instructions','#era-instructions');
      case 'rally-roster': return tip('rally','#rally-military','#rally-list');
      case 'diplomacy':
        if (byId('dip-espionage').hasAttribute('open')) return tip('espionage','#spy-brief','#spy-brief');
        return tip('diplomacy','#dip-relations summary','#dip-relations');
      case 'advisor-council': return tip('council','#council-offices button','#council-offices');
      case 'victory-screen': return tip('victory','#victory-paths','#victory-tracks');
      case 'event-history': return tip('history','.chronicle-pages','.chronicle-pages');
      case undefined: break;
      default: return;
    }
    if (!byId('map-orders').hidden) return;
    const selected = this.selected();
    const unit = selected ? state.units[selected] : undefined;
    // Once opened, a field note must survive the pointer's journey off the map to Dismiss.
    if (unit && !this.seen.has('combat') && (this.inspection === 'combat' || byId('combat-preview').hasAttribute('data-inspecting'))) {
      this.inspection = 'combat';
      return tip('combat','#combat-preview:not(.hidden)','#combat-preview');
    }
    if (byId('btn-attack').getAttribute('aria-pressed') === 'true' && unit) return;
    if (byId('btn-move').getAttribute('aria-pressed') === 'true' && awaitsOrders(unit)) return tip('destination','#btn-move');
    const slot = opening ? '#combat-preview' : undefined;
    if (unit && foundingSettler(state)?.id === unit.id && awaitsOrders(unit)) {
      if ((byId('btn-found-city') as HTMLButtonElement).disabled) return tip('relocate','#btn-move',slot);
      return tip('capital','#btn-found-city',slot);
    }
    if (step === 'results') return tip(step,'#btn-tech',slot);
    if (step === 'next') return tip(step,awaitsOrders(unit) ? '#btn-move' : '#btn-end-turn',slot);
    if (awaitsOrders(unit)) return tip('units','#btn-move',slot);
    const ready = nextReadyUnit(state,null);
    if (!ready) return tip(byId('turn-order-count').hidden ? 'turn' : 'orders','#btn-end-turn',slot);
    if (opening && !unit && state.civs.find(c => c.isHuman)?.activeTechId)
      return tip('units','#btn-end-turn',slot);
    if (!unit && !this.seen.has('map') && (this.inspection === 'map' || !byId('tile-readout').hasAttribute('data-empty'))) {
      this.inspection = 'map';
      return tip('map','#tile-readout:not([data-empty])','#combat-preview');
    }
  }

  render() {
    // Keep the field note in its parent dialog so closing a linked article restores keyboard focus.
    if (this.enabled && byId('codex-modal').hasAttribute('open') && this.panel.closest('dialog[open]')) return;
    this.marked.forEach(el => {
      el.removeAttribute('data-guide-target');
      const ids = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(id => id && id !== 'guide-text');
      if (ids.length) el.setAttribute('aria-describedby',ids.join(' '));
      else el.removeAttribute('aria-describedby');
    });
    this.marked = [];
    const hud = byId('hud'), state = this.state();
    const human = state.civs.find(c => c.isHuman)!;
    const dialog = document.activeElement?.closest('dialog[open]') ?? [...document.querySelectorAll('dialog[open]')].at(-1);
    // A new era and government choice accept player input before end-turn processing finishes.
    const turnBriefing = dialog?.id === 'government-choice' || dialog?.id === 'era-dispatch';
    const active = this.enabled && !state.winner && !isEliminated(state,human) && (turnBriefing || (!hud.inert && !hud.hasAttribute('aria-busy'))) &&
      !document.querySelector(':popover-open:not(#map-tooltip)');
    const hint = active ? this.context(dialog?.id) : undefined;
    if (hint && !this.seen.has(hint.key))
      this.marked = [...document.querySelectorAll<HTMLElement>(hint.targets)].filter(el => el.getClientRects().length > 0);
    const docked = hint && hint.key === this.inspection;
    this.current = this.marked.length || docked ? hint?.key : undefined;
    this.markMap(this.current === 'destination');
    byId('settings-guide').textContent = this.enabled ? 'Turn off tutorial hints' : 'Turn on tutorial hints';
    // Only a map briefing needs a locator. Inline hints already sit beside their controls.
    const briefing = !!this.current && !dialog && !hint?.before && !this.located.has(this.current);
    if (briefing) {
      this.locate.textContent = 'Show me';
      if (!this.locate.isConnected) this.panel.append(this.locate);
    } else this.locate.remove();
    if (!hint || !this.current) { this.panel.hidden = true; return; }
    const slot = hint.before ? document.querySelector(hint.before)! : byId('guide-map-slot');
    if (this.panel.nextElementSibling !== slot) slot.before(this.panel);
    this.panel.hidden = false;
    this.panel.dataset.lesson = this.current;
    this.panel.classList.toggle('briefing', briefing);
    this.panel.classList.toggle('on-map', !briefing && !hint.before);
    if (briefing || hint.before) {
      this.panel.style.removeProperty('top');
      this.panel.style.removeProperty('left');
    }
    let [title, copy]: [string, string] = [...lessons[this.current]];
    const opening = this.firstCampaign && state.turn <= 3;
    this.panel.toggleAttribute('data-opening',opening);
    const tour = byId('guide-tour');
    tour.hidden = !(opening && this.current === 'capital');
    if (opening && this.current === 'capital')
      copy = 'Settle here, or choose Move to survey another tile.';
    if (this.current === 'orders' && !dialog)
      copy = 'Select the action in the bottom right to open your next order.';
    if (opening && this.current === 'production')
      copy = 'Compare what each project does and how long it takes. Choose Queue to start it.';
    if (opening && this.current === 'units') {
      title = 'Explore with your unit';
      copy = this.selected() ? 'Choose Move, then a nearby blue tile to explore the land around your capital.' :
        'Choose Give orders in the bottom right to select a ready unit.';
    }
    if (opening && this.current === 'destination')
      copy = 'Choose Show me to locate a reachable tile. Select that tile to send your unit there.';
    if (this.current === 'next' && dialog?.id === 'turn-decisions') {
      const city = Object.values(state.cities).find(c => c.ownerCivId === human.id && !c.productionQueue.length &&
        c.lastCompletedProduction && c.lastCompletedProduction.turn >= state.turn - 1);
      copy = city?.lastCompletedProduction
        ? `${city.name} finished ${orderName(city.lastCompletedProduction)}. Choose its next project, or go back to the map to explore.`
        : 'Choose an open order to set your next goal, or go back to the map to explore.';
    }
    if (this.current === 'results') {
      const capital = Object.values(state.cities).find(c => c.ownerCivId === human.id && c.isCapital);
      const project = capital?.productionQueue[0];
      const tech = human.activeTechId && TECHS_BY_ID[human.activeTechId];
      const production = capital && project
        ? `${capital.name} has ${capital.productionProgress}/${getProductionItemCost(project.kind,project.id,human)} production toward ${orderName(project)}.`
        : capital?.lastCompletedProduction ? `${capital.name} finished ${orderName(capital.lastCompletedProduction)}.` : 'Open your capital to choose a project.';
      const science = tech ? `${tech.name} has ${human.techProgress}/${researchCost(human,tech,state)} science.` : 'Open research to choose a discovery.';
      copy = production + ' ' + science;
    }
    if (this.current === 'research' && human.activeTechId)
      copy = 'View details opens the Codex. Choose Switch research to change discoveries, or select an advisor portrait for advice.';
    if (this.current === 'earthworks' && !byId('growth-preview').hidden)
      copy = 'Compare the yields and defensive cover. Spend gold to make this change permanent. You can leave the preview to keep the plot as it is.';
    if (this.current === 'growth' && !byId('growth-preview').hidden)
      copy = 'Compare the yield change, then choose Build to use this growth opportunity on the selected plot.';
    if (opening && this.current === 'destination' && this.located.has('destination'))
      copy = 'Select the marked tile to move there. With the map focused, press Enter.';
    if (this.current === 'destination' && !this.tileBounds())
      copy = 'Choose a blue-washed tile to move this turn, or a farther destination for a multi-turn march.';
    const guideReading = byId('guide-reading');
    const article = opening && this.current === 'capital' ? undefined : reading[this.current];
    guideReading.hidden = !article;
    if (article) {
      const key = 'mechanics/' + article;
      if (guideReading.firstElementChild?.getAttribute('data-codex') !== key) guideReading.replaceChildren(codexLink(key));
    }
    if (byId('guide-heading').textContent !== title) byId('guide-heading').textContent = title;
    if (byId('guide-text').textContent !== copy) byId('guide-text').textContent = copy;
    for (const el of this.marked) {
      el.dataset.guideTarget = '';
      el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'),'guide-text'].filter(Boolean).join(' '));
    }
    if (!briefing && !hint.before) {
      if (this.current === 'destination') this.trackTile();
      else this.place(this.marked[0]!.getBoundingClientRect());
    }
  }

  trackTile() {
    if (this.current !== 'destination' || !this.located.has('destination')) return;
    const tile = this.tileBounds();
    const visible = tile && tile.top >= 0 && tile.bottom <= innerHeight && tile.left >= 0 && tile.right <= innerWidth;
    if (tile && !visible) {
      if (!this.locate.isConnected) {
        this.locate.textContent = 'Locate tile';
        this.panel.append(this.locate);
      }
    } else this.locate.remove();
    this.place(visible ? tile : this.marked[0]!.getBoundingClientRect());
  }

  private place(box: DOMRect) {
    const center = box.left + box.width / 2;
    const left = Math.max(8, Math.min(innerWidth - this.panel.offsetWidth - 8, center - this.panel.offsetWidth / 2));
    const above = box.top >= this.panel.offsetHeight + 20;
    this.panel.style.left = left + 'px';
    this.panel.style.top = (above ? box.top - this.panel.offsetHeight - 10 : box.bottom + 10) + 'px';
    this.panel.style.setProperty('--guide-pointer', Math.max(14, Math.min(this.panel.offsetWidth - 14, center - left)) + 'px');
    this.panel.dataset.side = above ? 'above' : 'below';
  }
}
