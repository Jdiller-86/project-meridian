import { orderName, productionForecast, productionRate, turnsToFinish, type CityPage } from './cityPlanning.js';
import { supplyPartner } from './productionSupply.js';
import { programReward, projectArt } from './cityPrograms.js';
import { insightNote } from './insightNote.js';
import { BUILDINGS_BY_ID, CARAVANS, CIVS_BY_ID, EARTHWORKS_TECH, IMPROVEMENTS_BY_ID, RESOURCES_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  improvementRecommendations, productionRecommendations, productionGoldPrice, cityWorkforce, computeCityYields, foodToGrow, getAvailableBuilds,
  caravanFleet, caravanDestinations, caravanReturns, caravanService, railwayQuote, freightPowered, terraformPlots, tileYields, depositCopies,
  getProductionItemCost, growthPlots, isProductionAvailable, type City, type Civilization, type GameCommand, type GameState,
  greatPersonThreshold, type ResourceId,
} from '@meridian/sim-core';
import { CartographyDropdown } from './CartographyDropdown.js';
import { cityOutlook, renderLoyalty } from './loyaltySurvey.js';
import { art, entries, eras, wonderKey } from './codexEntries.js';
import { advisorSeal } from './advisorSeal.js';
import { offices, portrait } from './AdvisorCouncil.js';
import { unitPortrait } from './unitArt.js';
import './cityScreen.css';

const asset = (name: string) => '/assets/city-ledger/' + name + '.webp';
const improvementArt = (key: string) => '/assets/improvements/' + key + '.webp';
const yieldNames = {food: 'food', prod: 'production', trade: 'trade'};
const id = (name: string) => document.getElementById(name)!;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function image(src: string) {
  const img = el('img');
  img.src = src;
  img.alt = '';
  return img;
}
function progress(label: string, value: number, max: number) {
  const bar = el('progress');
  bar.max = max;
  bar.value = value;
  bar.setAttribute('aria-label', label);
  return bar;
}
function action(text: string, label: string, key: string, click: () => void) {
  const btn = el('button', text);
  btn.type = 'button';
  btn.className = 'hud-btn';
  btn.setAttribute('aria-label', label);
  btn.dataset.tip = label;
  btn.dataset.cityAction = key;
  btn.onclick = click;
  return btn;
}
function entry(name: string, detail: string, src?: string, stats?: string) {
  const row = el('div');
  row.className = 'city-entry';
  if (src) row.append(image(src));
  const copy = el('div');
  copy.append(el('strong', name), el('small', detail));
  if (stats) copy.append(el('small', stats));
  row.append(copy);
  return row;
}
export class CityScreen {
  private cityId = '';
  private section = 'production';
  private previewPlot = '';
  private earthworks = false;
  private confirmKey = '';
  private readonly dialog = document.querySelector<HTMLDialogElement>('#city-modal')!;
  private readonly focus = document.querySelector<CartographyDropdown>('#city-focus')!;
  private readonly filter = document.querySelector<CartographyDropdown>('#city-filter')!;

  private requireConfirm(key: string, run: () => void) {
    if (this.confirmKey === key) {
      this.confirmKey = '';
      run();
      return;
    }
    this.confirmKey = key;
    this.render();
  }

  private clearConfirm() {
    this.confirmKey = '';
  }

  constructor(private readonly dispatch: (cmd: GameCommand) => unknown, private readonly state: () => GameState,
    private readonly surveyMap:(home:City,target:City)=>void,
    private readonly locateDeposit:(pos:{x:number;y:number})=>void,
    private readonly negotiateSupply:(partner:string,resource:ResourceId)=>void) {
    id('btn-close-city').onclick = () => this.dialog.close();
    id('city-earthworks').onclick = () => {
      this.earthworks = !this.earthworks;
      this.previewPlot = '';
      id('growth-result').textContent = '';
      this.render();
    };
    this.dialog.onclick = e => { if (e.target === this.dialog) this.dialog.close(); };
    for (const btn of this.dialog.querySelectorAll<HTMLButtonElement>('[data-section]')) {
      btn.onclick = () => {
        this.clearConfirm();
        this.section = btn.dataset.section!;
        this.render();
        id('city-pages').scrollTop = 0;
      };
    }
    this.focus.configure('City focus', [['balanced', 'Balanced'], ['food', 'Food'], ['production', 'Production'], ['trade', 'Trade']]);
    this.focus.onchange = () => this.dispatch({ type: 'SET_CITY_FOCUS', cityId: this.cityId, focus: this.focus.value as City['focus'] });
    this.filter.configure('Filter build catalogue', [['all', 'All projects'], ['unit', 'Units'], ['building', 'Buildings'], ['wonder', 'Wonders & projects']]);
    this.filter.onchange = () => this.render();
    id('btn-rush-buy').onclick = () => this.requireConfirm('rush', () => this.dispatch({ type: 'RUSH_BUY', cityId: this.cityId }));
  }

  open(cityId: string, section: CityPage = 'production') {
    this.clearConfirm();
    this.earthworks = false;
    this.cityId = cityId;
    id('city-purchase-receipt').textContent = '';
    this.section = section;
    this.previewPlot = '';
    id('growth-result').textContent = '';
    this.filter.value = 'all';
    if (!this.dialog.open) this.dialog.showModal();
    this.render();
    id('city-pages').scrollTop = 0;
  }

  showPurchase(cityId: string, message: string) {
    if (this.dialog.open && this.cityId === cityId) id('city-purchase-receipt').textContent = message;
  }

  reviewProduction(cityId: string, itemId: string) {
    this.open(cityId);
    const id = CSS.escape(itemId);
    const target = this.dialog.querySelector<HTMLElement>('[data-queued-project="' + id + '"]') ??
      this.dialog.querySelector<HTMLButtonElement>('[data-city-action="add-' + id + '"]');
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  }

  render() {
    if (!this.dialog.open) return;
    const state = this.state();
    const city = state.cities[this.cityId];
    const civ = state.civs.find(c => c.isHuman);
    if (!city || !civ || city.ownerCivId !== civ.id) { this.dialog.close(); return; }
    id('city-purchase-ledger').hidden = this.section !== 'production';
    id('city-purchase-balance').textContent = 'Treasury · ' + civ.gold + ' gold';
    const last = (document.activeElement as HTMLElement | null)?.dataset.cityAction;
    const workforce = cityWorkforce(state, city);
    const y = computeCityYields(state, city, workforce);
    const era = eras[civ.era - 1]!;
    (id('city-panorama') as HTMLImageElement).src = asset(era.toLowerCase());
    id('city-name').textContent = city.name;
    id('city-context').textContent = (city.isCapital ? 'Capital' : 'City') + ' · ' + era + ' era';
    id('city-population').textContent = String(city.population);
    id('city-pop-label').textContent = 'Population ' + city.population + ' ·';
    const change=cityOutlook(state,city).projected-city.loyalty;
    id('city-loyalty').querySelector('span')!.textContent = 'Loyalty ' + city.loyalty + '/100'+
      (change ? ' · '+(change>0?'+':'−')+Math.abs(change)+'/turn' : '');
    const stats = [
      ['food', 'Food surplus', y.netFood], ['production', 'Production', y.prod],
      ['gold', 'Net gold', y.gold], ['science', 'Science', y.science], ['culture', 'Culture', y.culture],
    ] as const;
    id('city-yields').replaceChildren(...stats.map(([icon, label, value]) => {
      const block = el('div'), term = el('dt', label), amount = el('dd', (value > 0 ? '+' : '') + value);
      if (icon === 'culture') block.dataset.tip = 'Expands city borders, pressures nearby rivals, and fills your empire’s Great Person pool for automatic Cultural Victory milestones.';
      term.prepend(image(art('icons', icon)));
      block.append(term, amount);
      return block;
    }));
    const landPage = this.section === 'citizens' || this.section === 'improvements';
    const remaining = city.pendingImprovements ?? 0;
    id('city-improvement-count').hidden = !remaining;
    id('city-improvement-count').textContent = String(remaining);
    for (const btn of this.dialog.querySelectorAll<HTMLButtonElement>('[data-section]')) {
      const selected = btn.dataset.section === this.section;
      btn.setAttribute('aria-pressed', String(selected));
      const page = id(btn.getAttribute('aria-controls')!);
      page.hidden = page.id === 'citizens-page' ? !landPage : !selected;
    }
    if (this.section === 'production') this.production(state, city, civ, y.prod);
    else if (landPage) this.citizens(city, workforce, y);
    else if (this.section === 'trade') this.trade(state,city,civ);
    else if (this.section==='loyalty') renderLoyalty(state,city,target=>{
      this.dialog.close();this.surveyMap(city,target);
    });
    else this.holdings(state, city);
    if (last && (document.activeElement === document.body || document.activeElement === this.dialog)) {
      const replacement = this.dialog.querySelector<HTMLButtonElement>('[data-city-action="' + CSS.escape(last) + '"]:not(:disabled)');
      const queue = last.startsWith('buy-') ? this.dialog.querySelector<HTMLButtonElement>('[data-city-action="add-' + CSS.escape(last.slice(4)) + '"]') : null;
      (replacement ?? queue ?? this.dialog.querySelector<HTMLButtonElement>('[data-section][aria-pressed=true]'))?.focus({ preventScroll: true });
    }
  }

  private production(state: GameState, city: City, civ: Civilization, output: number) {
    const avail = getAvailableBuilds(state, city);
    const recommendations = productionRecommendations(state, city, avail);
    const rateFor = (id: string) => productionRate(civ,id,output);
    const head = city.productionQueue[0];
    const current = id('city-active-prod');
    const rush = id('btn-rush-buy') as HTMLButtonElement;
    current.replaceChildren();
    const finished = city.lastCompletedProduction;
    if (finished) {
      current.append(entry(orderName(finished), ['Last completed · Turn ' + finished.turn, programReward(finished.id)].filter(Boolean).join(' · '),
        finished.kind === 'unit' ? unitPortrait(finished.id) : projectArt(finished.id)));
    }
    rush.hidden = !head;
    id('city-rush-note').textContent = '';
    if (!head) current.append(el('p', 'No active production. Add a project from the catalogue.'));
    else {
      const cost = getProductionItemCost(head.kind, head.id, civ);
      const fixed = head.id === 'world_bank';
      const forecast = productionForecast(state,city,civ,output,avail);
      const left = forecast.turns;
      const ready = isProductionAvailable(avail, head);
      const project = el('div');
      project.className = 'current-project';
      const caption = el('div');
      caption.append(el('small', forecast.missing ? 'Current order' : 'Producing'), el('h4', orderName(head)));
      project.append(image(head.kind === 'unit' ? unitPortrait(head.id) : projectArt(head.id)), caption);
      current.append(project,
        progress('City production', city.productionProgress, cost),
        el('p', Math.floor(city.productionProgress) + ' / ' + cost + (fixed ? ' turns' : ' production') + ' · ' +
          (forecast.detail || left + (left === 1 ? ' turn remaining' : ' turns remaining'))));
      const price = productionGoldPrice(civ,head,city.productionProgress);
      rush.textContent = (this.confirmKey === 'rush' ? 'Confirm rush · ' : 'Rush buy · ') + price + ' gold';
      const mustBuild = head.kind === 'wonder' || !!BUILDINGS_BY_ID[head.id]?.program;
      rush.hidden = mustBuild;
      rush.disabled = !ready || civ.gold < price;
      rush.dataset.tip = !ready ? 'Production requirements must be met before you can rush this order.' :
        civ.gold < price ? 'You need ' + (price - civ.gold) + ' more gold to finish ' + orderName(head) + ' immediately.' :
        'Finish ' + orderName(head) + ' immediately. Your treasury will have ' + (civ.gold - price) + ' gold left.';
      id('city-rush-note').textContent = forecast.missing ?
        (forecast.missing.some(d=>d.location) ? 'Clear the deposit for the next supply check, or arrange an import. ' :
          'Connect a deposit or arrange an import. ') + 'This order resumes when supply returns. To switch work, move another order to the front.' :
        fixed && (ready || !forecast.needsOrder) ? 'Replacing or moving the World Bank out of first place resets its construction time.' :
        !ready ? 'Requirements are no longer met. Reorder or remove this project.' :
        mustBuild ? 'This project must be built over time.' : '';
      if (forecast.missing) {
        const choices = el('div');
        choices.className = 'supply-actions';
        for (const {resource,name,location} of forecast.missing) {
          if (location) choices.append(action('Show ' + name + ' deposit','Show occupied ' + name + ' deposit on the map',
            'locate-' + resource, () => { this.dialog.close(); this.locateDeposit(location); }));
          const partner = supplyPartner(state,civ.id,resource);
          if (partner) choices.append(action('Negotiate for ' + name,'Negotiate for ' + name + ' with ' + CIVS_BY_ID[partner.templateId]!.name,
            'import-' + resource, () => { this.dialog.close(); this.negotiateSupply(partner.id,resource); }));
        }
        if (choices.childElementCount) current.append(choices);
      }
    }
    id('city-queue').replaceChildren(...city.productionQueue.map((order, index, queue) => {
      const item = el('li');
      item.dataset.queuedProject = order.id;
      item.tabIndex = -1;
      item.append(el('span', String(index + 1).padStart(2, '0')), el('strong', orderName(order)));
      for (const op of ['earlier', 'later', 'remove'] as const) {
        const label = op === 'remove' ? 'Remove ' + orderName(order) : 'Move ' + orderName(order) + ' ' + op;
        const btn = action('', label, op + index, () => this.dispatch({ type: 'EDIT_QUEUE', cityId: city.id, index, action: op }));
        btn.append(image(op === 'remove' ? '/assets/ui/controls/frames/ctrl_close.png' : '/assets/ui/folio/pointer.webp'));
        btn.disabled = (op === 'earlier' && index === 0) || (op === 'later' && index === queue.length - 1);
        item.append(btn);
      }
      return item;
    }));
    const list = id('city-build-list');
    list.replaceChildren();
    // A program that just ran rests before its venue can host it again: show it, don't hide it.
    if (this.filter.value === 'all' || this.filter.value === 'wonder') {
      for (const b of Object.values(BUILDINGS_BY_ID)) {
        const ready = city.programReadyTurn?.[b.id] ?? 0;
        if (!b.program || ready <= state.turn || !city.buildings.includes(b.program.venue)) continue;
        const row = entry(b.name, b.description, projectArt(b.id), programReward(b.id));
        const choice = el('div');
        choice.className = 'city-price';
        choice.append(el('small', 'Ready turn ' + ready));
        const btn = action('Resting', b.name + ' is resting', 'rest-' + b.id, () => {});
        btn.disabled = true;
        btn.dataset.tip = 'The ' + BUILDINGS_BY_ID[b.program.venue]!.name + ' rests until turn ' + ready + ' before it can host another ' + b.name + '.';
        choice.append(btn);
        row.append(choice);
        list.append(row);
      }
    }
    for (const def of [...avail.buildings.filter(b => b.program), ...avail.units, ...avail.buildings.filter(b => !b.program)]) {
      const kind = 'attack' in def ? 'unit' : def.kind === 'module' ? 'wonder' : def.kind;
      if (this.filter.value !== 'all' && this.filter.value !== (kind === 'project' ? 'wonder' : kind)) continue;
      const cost = getProductionItemCost(kind, def.id, civ);
      const stats = 'attack' in def ? 'Attack ' + def.attack + ' · Defense ' + def.defense + ' · Moves ' + def.move +
        (def.sightBonus ? ' · +' + def.sightBonus + ' sight' : '') : programReward(def.id) || undefined;
      const row = entry(def.name, 'attack' in def ? def.role : def.description + insightNote(state, civ, def.id), kind === 'unit' ? unitPortrait(def.id) : projectArt(def.id), stats);
      const choice = el('div');
      choice.className = 'city-price';
      const queued = kind !== 'unit' && city.productionQueue.some(p => p.id === def.id);
      const btn = action(queued ? 'Queued' : 'Queue', (queued ? 'Queued ' : 'Queue ') + def.name, 'add-' + def.id, () =>
        this.dispatch({ type: 'QUEUE_PRODUCTION', cityId: city.id, kind, id: def.id }));
      const progress = head || def.id === 'world_bank' ? 0 : city.productionProgress;
      const turns = turnsToFinish(cost, progress, rateFor(def.id));
      const duration = turns === null ? '' : turns + (turns === 1 ? ' turn' : ' turns');
      const payoff = row.querySelector('small')!;
      payoff.id = 'production-payoff-' + def.id;
      let costAndTime = cost + (def.id === 'world_bank' ? ' turns' : ' production');
      if (!queued && def.id !== 'world_bank') {
        costAndTime += duration ? ' · About ' + duration + (head ? ' of work' : ' to finish') : ' · No production income';
      }
      const priceLabel = el('small', costAndTime);
      priceLabel.className = 'project-estimate';
      priceLabel.id = 'production-cost-' + def.id;
      payoff.parentElement!.append(priceLabel);
      btn.setAttribute('aria-describedby', payoff.id + ' ' + priceLabel.id);
      const estimate = duration ? 'About ' + duration + ' to finish once work begins.' :
        'The city needs to produce more before it can finish this order.';
      btn.dataset.tip = queued ? def.name + ' is already in this city’s queue.' :
        (head ? 'Add ' + def.name + ' after ' + (city.productionQueue.length === 1 ? 'the current order' :
          'the ' + city.productionQueue.length + ' orders already in line') + '. ' : 'Start ' + def.name + ' now. ') + estimate;
      btn.disabled = queued;
      if (kind === 'unit') {
        row.classList.add('city-unit-offer');
        const price = productionGoldPrice(civ,{kind,id:def.id},0);
        const buyKey = 'buy-' + def.id;
        const confirmingBuy = this.confirmKey === buyKey;
        const buy = action(
          (confirmingBuy ? 'Confirm · ' : 'Buy · ') + price + ' gold',
          (confirmingBuy ? 'Confirm buying ' : 'Buy ') + def.name + ' for ' + price + ' gold',
          buyKey,
          () => this.requireConfirm(buyKey, () => this.dispatch({type:'BUY_UNIT',cityId:city.id,unitTypeId:def.id})),
        );
        buy.classList.add('hud-btn-gold');
        buy.disabled = civ.gold < price;
        buy.dataset.tip = buy.disabled ? 'Need ' + (price - civ.gold) + ' more gold to buy ' + def.name + '.' :
          'Recruit ' + def.name + ' immediately and keep the production queue in place.' +
          (def.id === 'settler' ? ' Uses one population.' : '');
        const buttons = el('div');
        buttons.className = 'city-unit-actions';
        buttons.append(btn,buy);
        choice.append(buttons);
      } else choice.append(btn);
      const picks = recommendations.filter(pick => pick.itemId === def.id);
      if (picks.length) {
        const seal = advisorSeal(def.name, picks, id('production-advice'), (kind === 'unit' ? 'units/' : 'buildings/') + def.id);
        seal.dataset.cityAction = 'advice-' + def.id;
        choice.prepend(seal);
      }
      row.append(choice);
      list.append(row);
    }
    if (!list.childElementCount) list.append(el('p', 'No eligible projects in this category.'));
  }

  private citizens(city: City, workforce: ReturnType<typeof cityWorkforce>, y: ReturnType<typeof computeCityYields>) {
    const needed = foodToGrow(city.population);
    const turns = turnsToFinish(needed,city.foodProgress,y.netFood);
    const growth = entry('Population ' + city.population, turns ? 'Next citizen in ' + turns + (turns === 1 ? ' turn' : ' turns') : 'Growth stalled', asset('citizens'));
    id('city-growth').replaceChildren(growth, progress('Population growth', city.foodProgress, needed),
      el('p', Math.floor(city.foodProgress) + ' / ' + needed + ' food stored'),
      el('p', y.food + ' food harvested · ' + city.population * 2 + ' consumed per turn'),
      el('p', 'Happiness supports ' + workforce.happyCap + ' workers.'));
    this.focus.value = city.focus;
    id('city-workers').textContent = workforce.workers + ' working · ' + city.lockedTiles.length + ' pinned · City center worked automatically';
    const pinsFull = city.lockedTiles.length >= workforce.workers;
    const state = this.state();
    const width = state.map.width;
    const planning = this.section === 'improvements';
    const engineering = planning && this.earthworks;
    const works = engineering ? terraformPlots(state, city) : [];
    const choices = planning && !engineering ? growthPlots(state, city, workforce.plots) : [];
    const recommendations = choices.length ? improvementRecommendations(state, city, workforce, choices, y.netFood) : [];
    const civ = state.civs.find(c => c.id === city.ownerCivId)!;
    const remaining = city.pendingImprovements ?? 0;
    const switchMode = id('city-earthworks') as HTMLButtonElement;
    switchMode.setAttribute('aria-pressed', String(engineering));
    switchMode.disabled = !civ.unlockedTechs.includes(EARTHWORKS_TECH.id);
    switchMode.textContent = switchMode.disabled ? 'Earthworks · requires ' + EARTHWORKS_TECH.name :
      engineering ? 'Back to improvements' : 'Survey earthworks';
    id('city-growth').hidden = planning;
    id('city-growth-heading').hidden = planning;
    id('growth-plan').hidden = !planning;
    id('growth-result').hidden = !planning;
    id('growth-title').textContent = remaining ? remaining + (remaining === 1 ? ' improvement ready' : ' improvements ready') : 'Improved land';
    id('growth-help').textContent = choices.length ? 'Choose a numbered plot on the map or in the list. Review the improvement, then choose Build.' :
      remaining ? 'Your improvement is saved. Look for a luxury or strategic deposit, or eligible land beside the city or another improvement.' :
      'Each new citizen earns one tile improvement. Improve a luxury or strategic deposit for extra supply, or improve land for a citizen to work.';
    id('city-governor').hidden = id('worker-help').hidden = planning;
    id('city-plots-title').textContent = planning ? (choices.length ? 'Choose a plot' : 'Built improvements') : 'Workable land';
    if (planning) id('city-workers').textContent = choices.length ? 'Resource copies are available for trade. Food, production and trade yields require a citizen.' :
      workforce.plots.some(p => p.tile.improvement) ? '' : 'No improvements built yet.';
    const options = new Map(choices.map((p, index) => [p.tile, { ...p.improvement, extraCopies: p.extraCopies, number: index + 1 }]));
    const surveys = new Map(works.map(({tile, work}, index) => [tile, {
      name: TERRAIN_BY_ID[work.from]!.name + ' → ' + TERRAIN_BY_ID[work.to]!.name,
      number:index + 1, work,
    }]));
    if (engineering) {
      id('growth-title').textContent = 'Terraform terrain';
      id('growth-help').textContent = 'Choose a numbered plot to preview a permanent change. Deposits, rivers and roads stay in place.';
      id('city-plots-title').textContent = 'Earthworks survey';
      id('city-workers').textContent = works.length ? 'Treasury · ' + civ.gold + ' gold' :
        'No eligible mountains or hills in this city’s territory. Settlements, occupied enemy positions and discovery sites are excluded.';
    }
    const preview = (key: string) => {
      this.previewPlot = key;
      id('growth-result').textContent = '';
      this.render();
      id('growth-preview').querySelector('button')?.focus();
    };
    const advice = id('growth-advice');
    advice.hidden = !recommendations.length;
    advice.replaceChildren();
    const lead = recommendations[0];
    if (lead) {
      const option = options.get(lead.tile)!;
      const title = option.name + ' on plot ' + option.number;
      advice.append(entry(offices[lead.office] + ' advisor recommends ' + title, lead.reason, portrait(lead.office)),
        action('Preview plot ' + option.number, 'Preview ' + title, 'advisor-preview', () => preview(lead.tile.x + ', ' + lead.tile.y)));
    }
    const panel = id('growth-preview');
    panel.replaceChildren();
    const selected = planning && choices.find(p => this.previewPlot === p.tile.x + ', ' + p.tile.y);
    const earthwork = works.find(p => this.previewPlot === p.tile.x + ', ' + p.tile.y);
    panel.hidden = !selected && !earthwork;
    if (earthwork) {
      const {tile, work} = earthwork;
      const before = tileYields(tile, civ, city);
      const after = tileYields({...tile, terrain:work.to, improvement:undefined}, civ, city);
      const report = (v: typeof after) => v.food + ' food · ' + v.prod + ' production · ' + v.trade + ' trade';
      panel.append(entry('Plot ' + surveys.get(tile)!.number + ' · ' + surveys.get(tile)!.name,
        'Now · ' + report(before) + '. After grading · ' + report(after) + ' when worked.',
        '/assets/terrain_connected/portraits/' + work.to + '.png'),
        el('p', work.from === 'mountain' ? 'Opens the pass to ordinary land units. Hills give defenders cover.' :
          'Removes the hills’ defensive cover. Land units move faster on open plains.'));
      if (tile.improvement) {
        panel.append(el('p', 'Removes the ' + IMPROVEMENTS_BY_ID[tile.improvement]!.name + ' on this plot.'));
        if (tile.resource && tile.connectedResource && depositCopies(tile) > 1) {
          panel.append(el('p', RESOURCES_BY_ID[tile.resource]!.name + ' supply falls from ' + depositCopies(tile) + ' copies to 1. An export may end.'));
        }
      }
      const build = action('Spend ' + work.gold + ' gold', 'Spend ' + work.gold + ' gold to terraform plot ' + surveys.get(tile)!.number,
        'fund-earthworks', () => {
          this.previewPlot = '';
          this.dispatch({type:'TERRAFORM_TILE', cityId:city.id, tile:{x:tile.x,y:tile.y}, from:work.from});
          if (this.state().map.tiles[tile.y * width + tile.x]?.terrain === work.to) {
            id('growth-result').textContent = TERRAIN_BY_ID[work.to]!.name + ' at ' + tile.x + ', ' + tile.y + ' · ' + work.gold + ' gold spent.';
            id('growth-result').focus();
          }
        });
      build.disabled = civ.gold < work.gold;
      build.classList.add('hud-btn-primary');
      panel.append(build);
      if (build.disabled) panel.append(el('small', 'Needs ' + (work.gold - civ.gold) + ' more gold.'));
    }
    if (selected) {
      const {tile, improvement} = selected;
      const before = tileYields(tile, civ, city);
      const after = tileYields({...tile, improvement: improvement.id}, civ, city);
      const changes = (['food', 'prod', 'trade'] as const).filter(key => before[key] !== after[key])
        .map(key => before[key] + ' → ' + after[key] + ' ' + yieldNames[key]);
      panel.append(entry('Plot ' + options.get(tile)!.number + ' · ' + improvement.name,
        (changes.length ? changes.join(' · ') + ' per turn when worked' : 'Worked tile yields stay the same') + insightNote(state, civ, improvement.id),
        improvementArt(improvement.id)));
      let supply = '';
      if (selected.extraCopies && tile.resource) {
        const name = RESOURCES_BY_ID[tile.resource]!.name;
        const copies = depositCopies(tile, improvement.id);
        supply = tile.connectedResource ? name + ' supply · ' + depositCopies(tile) + ' → ' + copies + ' copies' :
          name + ' supply · ' + copies + ' copies once connected';
        panel.append(entry(supply, 'This plot supplies your empire even without a citizen working here.', entries.get('resources/' + tile.resource)?.image));
      }
      if (tile.improvement) panel.append(el('p', 'Replaces the ' + IMPROVEMENTS_BY_ID[tile.improvement]!.name + '.'));
      const pick = recommendations.find(p => p.tile === tile);
      if (pick) panel.append(el('p', pick.reason));
      const build = action('Build ' + improvement.name, 'Build ' + improvement.name, 'build-improvement', () => {
        this.dispatch({type: 'IMPROVE_TILE', cityId: city.id, tile: {x: tile.x, y: tile.y}});
        if (this.state().map.tiles[tile.y * width + tile.x]?.improvement === improvement.id) {
          this.previewPlot = '';
          id('growth-result').textContent = improvement.name + ' built at ' + tile.x + ', ' + tile.y + '. ' + supply;
          id('growth-result').focus();
        }
      });
      build.classList.add('hud-btn-primary');
      panel.append(build);
    }
    const center = state.map.tiles[city.pos.y * width + city.pos.x]!;
    const cells = [center, ...workforce.plots.map(p => p.tile)].map(tile => {
      let dx = tile.x - city.pos.x;
      if (dx > width / 2) dx -= width;
      if (dx < -width / 2) dx += width;
      const dy = tile.y - city.pos.y;
      return { tile, x: dx - dy, y: dx + dy };
    });
    const xs = cells.map(c => c.x), ys = cells.map(c => c.y);
    const left = Math.min(...xs), top = Math.min(...ys);
    const cols = Math.max(...xs) - left + 2, rows = Math.max(...ys) - top + 2;
    const territory = id('city-territory');
    territory.classList.toggle('improvement-map', planning);
    territory.setAttribute('aria-label', engineering ? 'Choose a plot to terraform' : planning ? (choices.length ? 'Choose a plot to improve' : 'Improved land') : 'City territory and worker assignments');
    territory.style.aspectRatio = (2 * cols) + ' / ' + rows;
    territory.replaceChildren(...cells.map(({ tile, x, y }, i) => {
      const plot = workforce.plots[i - 1];
      const coord = tile.x + ', ' + tile.y;
      const pinned = plot?.locked ?? false;
      const option = engineering ? surveys.get(tile) : options.get(tile);
      const label = i === 0 ? 'City center' : planning ? (option ? 'Preview ' + option.name + ', plot ' + option.number : tile.improvement ? IMPROVEMENTS_BY_ID[tile.improvement]!.name : 'Unavailable') + ' at ' + coord :
        (pinned ? 'Unpin' : 'Pin') + ' ' + tile.terrain + ' at ' + coord;
      const tileButton = action('', label, 'map-' + tile.x + '-' + tile.y, () =>
        planning ? preview(coord) : this.dispatch({ type: 'TOGGLE_WORK_TILE', cityId: city.id, tile: { x: tile.x, y: tile.y } }));
      tileButton.className = 'city-land';
      tileButton.disabled = i === 0 || (planning ? !option : !pinned && pinsFull);
      tileButton.style.left = (100 * (x - left) / cols) + '%';
      tileButton.style.top = (100 * (y - top) / rows) + '%';
      tileButton.style.width = (200 / cols) + '%';
      tileButton.style.height = (200 / rows) + '%';
      tileButton.style.backgroundImage = 'url(/assets/terrain_connected/portraits/' + tile.terrain + '.png)';
      if (i === 0) {
        tileButton.classList.add('city-center');
        tileButton.append(image('/assets/cities/frames/city_era_' + civ.era + '.png'));
      } else if (planning) {
        tileButton.setAttribute('aria-pressed', String(!!option && coord === this.previewPlot));
        if (option) {
          tileButton.append(el('span', String(option.number)));
        }
        else if (tile.improvement) tileButton.append(image(improvementArt(tile.improvement)));
      } else {
        const working = i <= workforce.workers;
        if (tile.improvement) {
          const site = image(improvementArt(tile.improvement));
          site.className = 'plot-improvement';
          tileButton.append(site);
        }
        tileButton.setAttribute('aria-pressed', String(pinned));
        const assignment = working ? (pinned ? 'Working · pinned' : 'Working · governor assigned') : (pinned ? 'Idle · pinned' : 'Idle');
        tileButton.setAttribute('aria-description', assignment);
        tileButton.dataset.tip = assignment + ' · ' + label;
        if (working) {
          const citizen = image(asset('citizen-worker'));
          citizen.className = 'plot-citizen';
          tileButton.append(citizen);
        }
        if (pinned) {
          const pin = image('/assets/ui/folio/checked.webp');
          pin.className = 'plot-pin';
          tileButton.append(pin);
        }
      }
      return tileButton;
    }));
    const ledger = engineering ? workforce.plots.filter(p => surveys.has(p.tile))
      .sort((a, b) => surveys.get(a.tile)!.number - surveys.get(b.tile)!.number) : workforce.plots;
    const plotRows = ledger.flatMap<HTMLElement>(({tile, yields, locked}, i) => {
      const coord = tile.x + ', ' + tile.y;
      if (engineering) {
        const survey = surveys.get(tile)!;
        const row = action('', 'Preview ' + survey.name + ' at ' + coord, 'earthwork-' + coord, () => preview(coord));
        row.className = 'plot-choice';
        row.setAttribute('aria-pressed', String(earthwork?.tile === tile));
        const number = el('span', String(survey.number));
        number.className = 'plot-number';
        const copy = el('span');
        copy.append(el('strong', survey.name), el('small', coord));
        row.append(number, image('/assets/terrain_connected/portraits/' + tile.terrain + '.png'), copy, el('span', survey.work.gold + ' gold'));
        return earthwork?.tile === tile ? [row, panel] : [row];
      }
      if (planning && choices.length) {
        const option = options.get(tile);
        if (!option) return [];
        const resource = tile.resource && RESOURCES_BY_ID[tile.resource];
        const terrain = TERRAIN_BY_ID[tile.terrain]!.name;
        const site = resource && (!resource.revealTech || civ.unlockedTechs.includes(resource.revealTech))
          ? terrain + ' · ' + resource.name : terrain;
        const row = action('', 'Preview ' + option.name + ', plot ' + option.number + ' at ' + coord,
          'preview-' + coord, () => preview(coord));
        row.className = 'plot-choice';
        const pick = recommendations.find(p => p.tile === tile);
        const advice = pick ? offices[pick.office] + ' advisor: ' + pick.reason : '';
        const benefit = option.extraCopies && resource ? '+' + option.extraCopies + ' ' + resource.name + (tile.connectedResource ? '' : ' once connected') :
          '+' + option.bonus + ' ' + yieldNames[option.yield];
        row.setAttribute('aria-description', [site, benefit, advice].filter(Boolean).join(' '));
        row.setAttribute('aria-pressed', String(coord === this.previewPlot));
        const number = el('span', String(option.number));
        number.className = 'plot-number';
        const copy = el('span');
        copy.append(el('strong', option.name), el('small', site + ' · ' + coord));
        const gain = el('span', benefit);
        gain.className = 'plot-gain';
        row.append(number, image(improvementArt(option.id)), copy, gain);
        if (pick) {
          const note = el('span');
          note.className = 'plot-advice';
          note.append(image(portrait(pick.office)), offices[pick.office] + ' advisor’s pick');
          row.append(note);
        }
        return selected && selected.tile === tile ? [row, panel] : [row];
      }
      if (planning && !tile.improvement) return [];
      const status = i < workforce.workers ? 'Working' : 'Idle';
      const row = entry(TERRAIN_BY_ID[tile.terrain]!.name + ' · ' + coord,
        (tile.improvement ? IMPROVEMENTS_BY_ID[tile.improvement]!.name + ' · ' : '') + status + ' · ' +
          yields.food + ' food · ' + yields.prod + ' production · ' + yields.trade + ' trade',
        tile.improvement ? improvementArt(tile.improvement) : '/assets/terrain_connected/portraits/' + tile.terrain + '.png');
      if (planning) return [row];
      const btn = action(locked ? 'Unpin' : 'Pin', (locked ? 'Unpin' : 'Pin') + ' plot ' + coord, 'plot-' + tile.x + '-' + tile.y, () =>
        this.dispatch({ type: 'TOGGLE_WORK_TILE', cityId: city.id, tile: {x: tile.x, y: tile.y} }));
      btn.disabled = !locked && pinsFull;
      btn.setAttribute('aria-pressed', String(locked));
      row.append(btn);
      return row;
    });
    if (!selected && !earthwork) plotRows.push(panel);
    id('city-plots').replaceChildren(...plotRows);
  }

  private trade(state: GameState, city: City, civ: Civilization) {
    const ledger = id('city-caravans'), destinations = id('city-trade-destinations');
    const fleet = caravanFleet(state,civ.id), routes = city.tradeRoutes ?? [];
    const ready = (city.caravans ?? 0) - routes.length;
    ledger.replaceChildren();
    destinations.replaceChildren();
    const picture = asset('projects/caravan'), rail = '/assets/trade/rail-freight.webp';
    if (!fleet.capacity) {
      ledger.append(entry('Research Currency', 'Currency unlocks caravan production and overland trade.', picture));
      destinations.textContent = 'Explore land between cities and meet their rulers to open foreign markets.';
      return;
    }
    ledger.append(entry(ready + ' ready in ' + city.name,
      fleet.built + ' outfitted · ' + fleet.queued + ' queued · ' + fleet.capacity + ' empire capacity', picture));
    const queued = city.productionQueue.some(p => p.id === 'caravan');
    const build = action(queued ? 'Caravan queued' : 'Outfit caravan · ' + BUILDINGS_BY_ID.caravan!.cost + ' production',
      'Queue a caravan in ' + city.name, 'trade-build', () => this.dispatch({type:'QUEUE_PRODUCTION',cityId:city.id,kind:'project',id:'caravan'}));
    build.disabled = queued || fleet.built + fleet.queued >= fleet.capacity;
    ledger.append(build, el('p','Your empire supports one caravan, plus one for every ' + CARAVANS.populationPerSlot + ' citizens.'));
    const railUnlocked = civ.unlockedTechs.includes('railroads');
    if (railUnlocked) {
      const office = entry('Build a railway', 'Send a caravan and let it pave the road to its destination. Then commission that route below. ' +
        (freightPowered(state,civ.id) ? 'Coal supplied.' : 'Connect or import Coal to start work.'), rail);
      office.id = 'city-rail-office';
      ledger.append(office);
    }
    for (const route of routes) {
      const length = route.path.length - 1;
      const name = state.cities[route.destinationId]!.name;
      const service = caravanService(state,civ.id,route.path,route.step);
      const row = entry(name, (service.train ? 'Rail freight · ' : '') + (route.step < length ? 'Outbound' : 'Homeward') +
        ' · ' + service.turns + (service.turns === 1 ? ' turn' : ' turns') + ' until payment', service.train ? rail : picture);
      const reward = caravanReturns(length, route.partnerId !== civ.id);
      row.querySelector('div')!.append(el('small', reward.food
        ? '+' + reward.food + ' food to ' + city.name : '+' + reward.gold + ' gold home · +' + reward.hostGold + ' gold to host'));
      const copy = row.querySelector('div')!;
      if (railUnlocked) {
        const quote = railwayQuote(state,city,route);
        if (quote.remaining) {
          const estimate = quote.remaining + (quote.remaining === 1 ? ' tile' : ' tiles') + ' · ' + quote.gold +
            ' gold remaining · ' + quote.remaining + (quote.remaining === 1 ? ' working turn' : ' working turns');
          copy.append(el('strong', route.buildingRail ? 'Railway under construction' : 'Railway estimate'), el('small',estimate));
          if (route.buildingRail) {
            copy.append(progress('Track laid to ' + name,route.path.length - quote.remaining,route.path.length),
              el('small',quote.reason ? 'Work paused. ' + quote.reason : CARAVANS.railGoldPerTile + ' gold per turn. Recall ends work and keeps the track.'));
          } else {
            const commission = action('Commission railway', 'Commission railway to ' + name,'rail-' + route.destinationId,
              () => this.dispatch({type:'COMMISSION_RAILWAY',cityId:city.id,destinationId:route.destinationId}));
            commission.disabled = !!quote.reason;
            copy.append(el('small',quote.reason ?? ('Pay ' + CARAVANS.railGoldPerTile + ' gold as each tile is laid.')),commission);
          }
        } else if (!quote.paved) copy.append(el('small','The caravan is joining the road between existing rail tiles.'));
        else copy.append(el('small',service.train ? 'Track complete.' : 'Track complete. Connect Coal to run freight.'));
      }
      const recallKey = 'recall-' + route.destinationId;
      const confirmingRecall = this.confirmKey === recallKey;
      row.append(action(
        confirmingRecall ? 'Confirm recall' : 'Recall',
        (confirmingRecall ? 'Confirm recalling ' : 'Recall ') + (service.train ? 'rail freight' : 'caravan') + ' from ' + name + ' and forfeit this trip’s payment',
        recallKey,
        () => this.requireConfirm(recallKey, () => this.dispatch({type:'RECALL_CARAVAN',cityId:city.id,destinationId:route.destinationId})),
      ));
      ledger.append(row);
    }
    const options = caravanDestinations(state,city);
    destinations.append(el('p','Caravans lay one road segment per turn. They pay on returning home and repeat until recalled.'));
    for (const {city:target,path} of options) {
      const foreign = target.ownerCivId !== civ.id, distance = path.length-1;
      const reward = caravanReturns(distance,foreign);
      const nation = state.civs.find(c => c.id === target.ownerCivId)!;
      const service = caravanService(state,civ.id,path);
      const row = entry(target.name, (foreign ? CIVS_BY_ID[nation.templateId]!.name : 'Domestic') + ' · ' +
        (service.train ? 'Rail · ' : '') + distance + ' tiles · ' + service.turns + ' turns round trip',service.train ? rail : undefined);
      const payoff = el('small',foreign ? '+' + reward.gold + ' gold home · +' + reward.hostGold + ' gold to host' + insightNote(state, civ, 'foreign_delivery') : '+' + reward.food + ' food to ' + city.name);
      row.querySelector('div')!.append(payoff);
      const send = action(service.train ? 'Send by rail' : 'Send', 'Send ' + (service.train ? 'rail freight' : 'caravan') + ' to ' + target.name, 'trade-' + target.id,
        () => this.dispatch({type:'SEND_CARAVAN',cityId:city.id,destinationId:target.id}));
      send.disabled = ready <= 0;
      row.append(send);
      destinations.append(row);
    }
    if (!options.length) destinations.append(el('p', 'Survey a land route of up to ' + CARAVANS.range + ' tiles to reach another city. Water, mountains, camps and hostile territory block caravans.'));
  }

  private holdings(state: GameState, city: City) {
    const inventory = [...city.buildings, ...(city.wonders ?? [])];
    const buildings = id('city-buildings');
    buildings.replaceChildren(...inventory.map(key => {
      const def = BUILDINGS_BY_ID[key];
      if (!def) {
        const wonder = entries.get(wonderKey(key));
        return entry(key, wonder?.kind ?? 'Wonder', wonder?.image);
      }
      return entry(def.name, def.description + (def.maintenance ? ' · ' + def.maintenance + ' gold upkeep' : ''), asset('projects/' + key));
    }));
    if (!inventory.length) buildings.append(el('p', 'No completed buildings or wonders yet.'));
    const tiles = state.map.tiles.filter(t => t.ownerCityId === city.id);
    const resources = new Map<string, number>();
    for (const tile of tiles) if (tile.connectedResource && tile.resource) {
      const name = RESOURCES_BY_ID[tile.resource]!.name;
      resources.set(name, (resources.get(name) ?? 0) + depositCopies(tile));
    }
    const garrison = Object.values(state.units).filter(u => u.ownerCivId === city.ownerCivId && !u.transportId && u.pos.x === city.pos.x && u.pos.y === city.pos.y);
    const owner = state.civs.find(c => c.id === city.ownerCivId)!;
    const gpThreshold = greatPersonThreshold(owner);
    id('city-survey').replaceChildren(
      entry('Territory', tiles.length + ' plots · ' + Math.floor(city.cultureTotal) + ' accumulated culture', asset('survey')),
      entry('Great People', Math.floor(owner.greatPersonCulture ?? 0) + ' / ' + gpThreshold + ' empire culture toward next automatic cultural milestone (not a map unit)'),
      entry('Connected resources', [...resources].map(([name, count]) => name + ' ×' + count).join(', ') || 'No connected resources'),
      entry('Garrison', garrison.map(u => UNITS_BY_ID[u.typeId]!.name + (u.isArmy ? ' army' : '')).join(', ') || 'No stationed units'),
      entry('Building upkeep', city.buildings.reduce((sum, key) => sum + (BUILDINGS_BY_ID[key]?.maintenance ?? 0), 0) + ' gold per turn'),
    );
  }
}
