import { CIVS_BY_ID, RESOURCE_LIST, BUILDINGS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  availableResource,
  relationshipFactors,
  relation,
  calculateRushBuyCost,
  computeCityYields,
  getAvailableBuilds,
  getAvailableTechs,
  getProductionItemCost,
  type GameCommand,
  type GameState,
  type GridCoord,
  type SimEvent,
} from '@meridian/sim-core';
import type { HoverInfo } from '../renderer/IsoMapView.js';

export interface HudActions {
  dispatch: (cmd: GameCommand) => void;
  onSelectUnit: (unitId: string | null, centerPos?: GridCoord) => void;
  onToggleMove: () => void;
  onEndTurn: () => void;
  onSave: () => void;
  onLoad: () => void;
  onNewGame: () => void;
}

export class HudController {
  private state: GameState;
  private selectedUnitId: string | null = null;
  private openCityId: string | null = null;
  private readonly actions: HudActions;

  private readonly turnEl = document.getElementById('hud-turn')!;
  private readonly goldEl = document.getElementById('hud-gold')!;
  private readonly sciPctEl = document.getElementById('hud-sci-pct')!;
  private readonly sciSlider = document.getElementById('hud-sci-slider') as HTMLInputElement;
  private readonly techBtn = document.getElementById('btn-tech')!;
  private readonly nextUnitBtn = document.getElementById('btn-next-unit')!;
  private readonly endTurnBtn = document.getElementById('btn-end-turn')!;
  private readonly coordEl = document.getElementById('hud-coord')!;
  private readonly terrainEl = document.getElementById('hud-terrain')!;
  private readonly yieldsEl = document.getElementById('hud-yields')!;
  private readonly featureRowEl = document.getElementById('hud-feature-row')!;
  private readonly featureEl = document.getElementById('hud-feature')!;
  private readonly zoomEl = document.getElementById('hud-zoom')!;

  private readonly combatPanel = document.getElementById('combat-preview')!;
  private readonly combatWinEl = document.getElementById('combat-win')!;
  private readonly combatAtkName = document.getElementById('combat-atk-name')!;
  private readonly combatAtkStr = document.getElementById('combat-atk-str')!;
  private readonly combatDefName = document.getElementById('combat-def-name')!;
  private readonly combatDefStr = document.getElementById('combat-def-str')!;

  private readonly unitBar = document.getElementById('unit-bar')!;
  private readonly unitThumb = document.getElementById('unit-thumb') as HTMLImageElement;
  private readonly unitNameEl = document.getElementById('unit-name')!;
  private readonly unitStatsEl = document.getElementById('unit-stats')!;
  private readonly stackTabsEl = document.getElementById('stack-tabs')!;
  private readonly moveStackChk = document.getElementById('chk-move-stack') as HTMLInputElement;
  private readonly openCityBtn = document.getElementById('btn-open-city')!;
  private readonly formArmyBtn = document.getElementById('btn-form-army')!;
  private readonly foundCityBtn = document.getElementById('btn-found-city')!;
  private readonly moveBtn = document.getElementById('btn-move')!;
  private readonly fortifyBtn = document.getElementById('btn-fortify')!;

  private readonly techModal = document.getElementById('tech-modal')!;
  private readonly techListEl = document.getElementById('tech-list')!;
  private readonly cityModal = document.getElementById('city-modal')!;
  private readonly cityTitleEl = document.getElementById('city-modal-title')!;
  private readonly cityYieldsEl = document.getElementById('city-yields')!;
  private readonly cityActiveProdEl = document.getElementById('city-active-prod')!;
  private readonly rushBuyBtn = document.getElementById('btn-rush-buy')!;
  private readonly cityBuildListEl = document.getElementById('city-build-list')!;
  private readonly toastEl = document.getElementById('hud-toast')!;

  constructor(initialState: GameState, actions: HudActions) {
    this.state = initialState;
    this.actions = actions;
    this.bindEvents();
    this.render();
  }

  get moveStack(): boolean {
    return this.moveStackChk.checked;
  }

  setState(state: GameState, selectedUnitId: string | null, events: SimEvent[] = []): void {
    this.state = state;
    this.selectedUnitId = selectedUnitId;
    this.render();
    this.showEventToast(events);
  }

  openCityModal(cityId: string): void {
    this.openCityId = cityId;
    this.cityModal.classList.remove('hidden');
    this.renderCityModal();
  }

  updateHover(info: HoverInfo | null): void {
    if (!info) {
      this.coordEl.textContent = '(—, —)';
      this.terrainEl.textContent = 'Out of bounds';
      this.yieldsEl.textContent = '—';
      this.featureRowEl.classList.add('hidden');
      this.combatPanel.classList.add('hidden');
      return;
    }
    this.coordEl.textContent = `(${info.x}, ${info.y})`;
    this.terrainEl.textContent = info.terrainName;
    this.yieldsEl.textContent = `${info.food}F / ${info.prod}P / ${info.trade}T`;
    if (info.featureText) {
      this.featureEl.textContent = info.featureText;
      this.featureRowEl.classList.remove('hidden');
    } else {
      this.featureRowEl.classList.add('hidden');
    }

    if (info.combatPreview) {
      this.combatPanel.classList.remove('hidden');
      this.combatWinEl.textContent = `${Math.round(info.combatPreview.winProbability)}%`;
      this.combatAtkName.textContent = info.combatPreview.attackerName;
      this.combatAtkStr.textContent = `${info.combatPreview.attackerEffective}`;
      this.combatDefName.textContent = info.combatPreview.defenderName;
      this.combatDefStr.textContent = `${info.combatPreview.defenderEffective}`;
    } else {
      this.combatPanel.classList.add('hidden');
    }
  }

  updateMoveMode(active: boolean): void {
    this.moveBtn.setAttribute('aria-pressed', String(active));
    this.moveBtn.textContent = active ? 'Choose destination…' : 'Move';
  }

  updateZoom(zoom: number): void {
    this.zoomEl.textContent = `${zoom.toFixed(2)}x`;
  }

  showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.setTimeout(() => this.toastEl.classList.add('hidden'), 2600);
  }

  private showEventToast(events: SimEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'CITY_FLIPPED')
        this.showToast(this.state.cities[ev.cityId]!.name + ' changed allegiance');
      else if (ev.type === 'LOYALTY_CHANGED' && ev.loss > 0)
        this.showToast(this.state.cities[ev.cityId]!.name + ' · Loyalty falling');
      else if (ev.type === 'CITY_FOUNDED') this.showToast(`Founded ${ev.name}!`);
      else if (ev.type === 'ARMY_FORMED') this.showToast('Formed 3x Army!');
      else if (ev.type === 'TECH_UNLOCKED') {
        const name = TECHS_BY_ID[ev.techId]?.name ?? ev.techId;
        this.showToast(`Tech Unlocked: ${name}!`);
      } else if (ev.type === 'RUINS_EXPLORED') {
        this.showToast(`Ancient Ruins: ${ev.reward}`);
      } else if (ev.type === 'COMBAT_RESOLVED') {
        this.showToast(
          ev.attackerWon ? 'Victory in combat!' : ev.withdrew ? 'Cavalry withdrew!' : 'Unit defeated!',
        );
      } else if (ev.type === 'COMMAND_REJECTED') {
        this.showToast(ev.reason);
      }
    }
  }

  private bindEvents(): void {
    this.sciSlider.addEventListener('input', () => {
      const rate = Number(this.sciSlider.value) / 100;
      this.actions.dispatch({ type: 'SET_SCIENCE_RATE', civId: 'civ_rome', rate });
    });

    const drawer = document.getElementById('diplomacy')!;
    const toggle = document.getElementById('btn-diplomacy')!;
    const close = () => {
      drawer.classList.add('hidden');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus();
    };
    toggle.onclick = () => {
      if (!drawer.classList.contains('hidden')) return close();
      drawer.classList.remove('hidden');
      toggle.setAttribute('aria-expanded', 'true');
      this.renderDiplomacy();
      document.getElementById('dip-close')!.focus();
    };
    document.getElementById('dip-close')!.onclick = close;
    drawer.onkeydown = (e) => {
      if (e.key === 'Escape') close();
    };
    this.endTurnBtn.addEventListener('click', () => this.actions.onEndTurn());
    document.getElementById('btn-save')!.addEventListener('click', () => this.actions.onSave());
    document.getElementById('btn-load')!.addEventListener('click', () => this.actions.onLoad());
    document.getElementById('btn-new')!.addEventListener('click', () => this.actions.onNewGame());

    this.nextUnitBtn.addEventListener('click', () => {
      const ready = Object.values(this.state.units).filter(
        (u) => u.ownerCivId === 'civ_rome' && u.movesLeft > 0 && !u.fortified,
      );
      if (ready.length === 0) return;
      const idx = ready.findIndex((u) => u.id === this.selectedUnitId);
      const next = ready[(idx + 1) % ready.length]!;
      this.actions.onSelectUnit(next.id, next.pos);
    });

    this.techBtn.addEventListener('click', () => {
      this.techModal.classList.remove('hidden');
      this.renderTechModal();
    });
    document.getElementById('btn-close-tech')!.addEventListener('click', () => {
      this.techModal.classList.add('hidden');
    });
    document.getElementById('btn-close-city')!.addEventListener('click', () => {
      this.openCityId = null;
      this.cityModal.classList.add('hidden');
    });

    this.techModal.addEventListener('click', (e) => {
      if (e.target === this.techModal) this.techModal.classList.add('hidden');
    });
    this.cityModal.addEventListener('click', (e) => {
      if (e.target === this.cityModal) {
        this.openCityId = null;
        this.cityModal.classList.add('hidden');
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.techModal.classList.add('hidden');
        this.openCityId = null;
        this.cityModal.classList.add('hidden');
      }
    });

    this.openCityBtn.addEventListener('click', () => {
      const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
      if (!unit) return;
      const city = Object.values(this.state.cities).find(
        (c) => c.ownerCivId === 'civ_rome' && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y,
      );
      if (city) this.openCityModal(city.id);
    });

    this.moveBtn.addEventListener('click', () => this.actions.onToggleMove());
    this.fortifyBtn.addEventListener('click', () => {
      if (this.selectedUnitId) {
        this.actions.dispatch({ type: 'FORTIFY_UNIT', unitId: this.selectedUnitId });
      }
    });
    this.foundCityBtn.addEventListener('click', () => {
      if (this.selectedUnitId) {
        this.actions.dispatch({ type: 'FOUND_CITY', settlerId: this.selectedUnitId });
      }
    });
    this.formArmyBtn.addEventListener('click', () => {
      const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
      if (unit) {
        this.actions.dispatch({ type: 'FORM_ARMY', tile: unit.pos, unitTypeId: unit.typeId });
      }
    });

    document.querySelectorAll('.focus-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.openCityId) return;
        const focus = (btn as HTMLElement).dataset['focus'] as
          | 'balanced'
          | 'food'
          | 'production'
          | 'trade';
        this.actions.dispatch({ type: 'SET_CITY_FOCUS', cityId: this.openCityId, focus });
      });
    });

    this.rushBuyBtn.addEventListener('click', () => {
      if (this.openCityId) {
        this.actions.dispatch({ type: 'RUSH_BUY', cityId: this.openCityId });
      }
    });
  }

  private renderDiplomacy(): void {
    const section = document.getElementById('dip-content')!;
    const human = this.state.civs.find((c) => c.isHuman)!;
    const met = this.state.civs.filter(
      (c) => c.id !== human.id && relation(this.state, human.id, c.id).met,
    );
    if (!met.length) {
      section.textContent = 'Explore to meet another civilization.';
      return;
    }
    const previous = section.querySelector('select')?.value;
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', 'Civilization');
    for (const c of met) picker.add(new Option(CIVS_BY_ID[c.templateId]!.name, c.id));
    if (met.some((c) => c.id === previous)) picker.value = previous!;
    picker.onchange = () => this.renderDiplomacy();
    const rival = met.find((c) => c.id === picker.value)!,
      def = CIVS_BY_ID[rival.templateId]!;
    const pair = relation(this.state, human.id, rival.id),
      war = pair.status === 'war';
    const factors = relationshipFactors(this.state, rival.id, human.id);
    const score = Object.values(factors).reduce((x, y) => x + y, 0);
    const signed = (n: number) => (n > 0 ? '+' + n : String(n));
    const heading = document.createElement('h3');
    heading.textContent = def.leader + ' · ' + def.personality.style;
    const status = document.createElement('p');
    status.className = war ? 'war' : '';
    status.textContent =
      pair.status[0]!.toUpperCase() + pair.status.slice(1) + ' · Relationship ' + signed(score);
    const breakdown = document.createElement('dl');
    for (const [label, value] of Object.entries(factors)) {
      const term = document.createElement('dt'),
        number = document.createElement('dd');
      term.textContent = label;
      number.textContent = signed(value);
      breakdown.append(term, number);
    }
    const action = document.createElement('button');
    action.className = 'hud-btn';
    action.textContent = war ? 'Propose Peace' : 'Declare War';
    const parties = { civId: human.id, targetCivId: rival.id };
    action.onclick = () =>
      this.actions.dispatch({ ...parties, type: war ? 'OFFER_PEACE' : 'DECLARE_WAR' });
    section.replaceChildren(picker, heading, status, breakdown, action);
    if (pair.status === 'peace' && pair.deals.some((d) => d.expires > this.state.turn)) {
      const alliance = document.createElement('button');
      alliance.className = 'hud-btn';
      alliance.textContent = 'Offer Alliance';
      alliance.onclick = () => this.actions.dispatch({ ...parties, type: 'OFFER_ALLIANCE' });
      section.append(alliance);
    }
    for (const deal of pair.deals.filter((d) => d.expires > this.state.turn)) {
      const line = document.createElement('p');
      line.textContent =
        (deal.buyer === human.id ? 'Importing ' : 'Exporting ') +
        deal.resource +
        ' until turn ' +
        deal.expires;
      section.append(line);
    }
    if (war) return;
    const offers = document.createElement('select');
    offers.setAttribute('aria-label', 'Trade resource');
    for (const res of RESOURCE_LIST)
      for (const buy of [true, false]) {
        const seller = buy ? rival : human,
          buyer = buy ? human : rival;
        if (availableResource(this.state, seller.id, res.id, false) < 1 || buyer.gold < 1) continue;
        offers.add(new Option((buy ? 'Buy ' : 'Sell ') + res.name, (buy ? 'buy/' : 'sell/') + res.id));
      }
    if (!offers.length) return;
    const trade = document.createElement('form');
    const gold = document.createElement('input');
    gold.type = 'number';
    gold.min = '1';
    gold.value = '5';
    gold.required = true;
    gold.setAttribute('aria-label', 'Gold price');
    const price = document.createElement('label');
    price.append('Gold ', gold);
    const submit = document.createElement('button');
    submit.className = 'hud-btn';
    submit.textContent = 'Trade';
    const terms = document.createElement('p');
    terms.textContent = '15 turns of supply for a one-time gold payment.';
    trade.append(terms, offers, price, submit);
    trade.onsubmit = (e) => {
      e.preventDefault();
      const [side, id] = offers.value.split('/');
      const resource = RESOURCE_LIST.find((r) => r.id === id)!.id;
      this.actions.dispatch({
        ...parties,
        type: 'TRADE_DEAL',
        buy: side === 'buy',
        resource,
        gold: gold.valueAsNumber,
      });
    };
    section.append(trade);
  }

  private render(): void {
    if (!document.getElementById('diplomacy')!.classList.contains('hidden')) this.renderDiplomacy();
    const rome = this.state.civs.find((c) => c.id === 'civ_rome')!;
    this.turnEl.textContent = String(this.state.turn);
    const victory = document.getElementById('victory-status')!;
    const winner = this.state.civs.find((c) => c.id === this.state.winner?.civId);
    victory.textContent = winner ? CIVS_BY_ID[winner.templateId]!.name + ' won by domination' : '';
    this.goldEl.textContent = String(rome.gold);
    const pct = Math.round(rome.scienceRate * 100);
    this.sciPctEl.textContent = `${pct}%`;
    this.sciSlider.value = String(pct);

    if (rome.activeTechId) {
      const tech = TECHS_BY_ID[rome.activeTechId];
      this.techBtn.textContent = `Tech: ${tech?.name ?? rome.activeTechId} (${rome.techProgress}/${tech?.cost ?? '?'})`;
    } else {
      this.techBtn.textContent = 'Select Tech';
    }

    const readyUnits = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === 'civ_rome' && u.movesLeft > 0 && !u.fortified,
    );
    this.nextUnitBtn.classList.toggle('hidden', readyUnits.length === 0);
    this.endTurnBtn.classList.toggle('hud-btn-ready', readyUnits.length === 0);

    this.renderUnitBar();
    if (this.openCityId) this.renderCityModal();
  }

  private renderUnitBar(): void {
    const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
    if (!unit) {
      this.unitBar.classList.add('hidden');
      return;
    }
    this.unitBar.classList.remove('hidden');
    const def = UNITS_BY_ID[unit.typeId];
    const thumbType =
      (
        {
          swordsman: 'warrior',
          pikeman: 'warrior',
          catapult: 'warrior',
          knight: 'horseman',
          caravel: 'galley',
        } as Record<string, string>
      )[unit.typeId] ?? unit.typeId;
    this.unitThumb.src = `/assets/units/${thumbType}/frames/idle_ne.png`;
    this.unitThumb.alt = def?.name ?? unit.typeId;
    this.unitNameEl.textContent = `${unit.isArmy ? '★ ' : ''}${def?.name ?? unit.typeId}${unit.isArmy ? ' Army' : ''}`;
    this.unitStatsEl.textContent = `HP ${unit.hp}/${unit.maxHp} • Moves ${unit.movesLeft} • Atk ${def?.attack ?? 0}/Def ${def?.defense ?? 0}`;

    const stack = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === unit.ownerCivId && u.pos.x === unit.pos.x && u.pos.y === unit.pos.y,
    );
    this.stackTabsEl.innerHTML = '';
    if (stack.length > 1) {
      for (const u of stack) {
        const b = document.createElement('button');
        b.className = `hud-btn ${u.id === unit.id ? 'hud-btn-primary' : ''}`;
        b.textContent = `${UNITS_BY_ID[u.typeId]?.name ?? u.typeId} (${u.hp})`;
        b.addEventListener('click', () => this.actions.onSelectUnit(u.id));
        this.stackTabsEl.appendChild(b);
      }
    }

    const onFriendlyCity = Object.values(this.state.cities).some(
      (c) => c.ownerCivId === 'civ_rome' && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y,
    );
    this.openCityBtn.classList.toggle('hidden', !onFriendlyCity);

    const matchingCount = stack.filter((u) => u.typeId === unit.typeId && !u.isArmy).length;
    this.formArmyBtn.classList.toggle('hidden', matchingCount < 3 || (def?.attack ?? 0) <= 0);
    this.foundCityBtn.classList.toggle('hidden', unit.typeId !== 'settler');
  }

  private renderTechModal(): void {
    const avail = getAvailableTechs(this.state, 'civ_rome');
    const rome = this.state.civs.find((c) => c.id === 'civ_rome')!;
    this.techListEl.innerHTML = '';
    for (const tech of avail) {
      const row = document.createElement('div');
      row.className = 'modal-item';
      row.innerHTML = `<div><strong>${tech.name}</strong> (${tech.cost} Sci)<br/><small>Unlocks: ${tech.unlocks.join(', ')}</small></div>`;
      const btn = document.createElement('button');
      btn.className = `hud-btn ${rome.activeTechId === tech.id ? 'hud-btn-primary' : ''}`;
      btn.textContent = rome.activeTechId === tech.id ? 'Active' : 'Research';
      btn.addEventListener('click', () => {
        this.actions.dispatch({ type: 'SELECT_TECH', civId: 'civ_rome', techId: tech.id });
        this.techModal.classList.add('hidden');
      });
      row.appendChild(btn);
      this.techListEl.appendChild(row);
    }
  }

  private renderCityModal(): void {
    if (!this.openCityId) return;
    const city = this.state.cities[this.openCityId];
    if (!city) {
      this.cityModal.classList.add('hidden');
      return;
    }
    const yields = computeCityYields(this.state, city);
    this.cityTitleEl.textContent = `${city.name} (Pop ${city.population})`;
    this.cityYieldsEl.textContent = `Food: ${yields.food} (Net ${yields.netFood >= 0 ? '+' : ''}${yields.netFood}) | Prod: ${yields.prod} | Trade: ${yields.trade} | Culture: ${yields.culture} | Loyalty: ${city.loyalty}/100`;

    const active = city.productionQueue[0];
    if (active) {
      const cost = getProductionItemCost(active.kind, active.id);
      const name =
        active.kind === 'unit' ? UNITS_BY_ID[active.id]?.name : BUILDINGS_BY_ID[active.id]?.name;
      const rushGold = calculateRushBuyCost(cost, city.productionProgress);
      this.cityActiveProdEl.textContent = `Producing: ${name ?? active.id} (${city.productionProgress}/${cost})`;
      this.rushBuyBtn.textContent = `Rush-Buy (${rushGold}g)`;
      this.rushBuyBtn.classList.remove('hidden');
    } else {
      this.cityActiveProdEl.textContent = 'No active production';
      this.rushBuyBtn.classList.add('hidden');
    }

    const avail = getAvailableBuilds(this.state, city);
    this.cityBuildListEl.innerHTML = '';
    for (const u of avail.units) {
      const row = document.createElement('div');
      row.className = 'modal-item';
      row.innerHTML = `<span><strong>${u.name}</strong> (${u.cost} Prod) — Atk ${u.attack}/Def ${u.defense}/Mv ${u.move}</span>`;
      const btn = document.createElement('button');
      btn.className = 'hud-btn';
      btn.textContent = 'Build';
      btn.addEventListener('click', () => {
        this.actions.dispatch({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'unit', id: u.id });
      });
      row.appendChild(btn);
      this.cityBuildListEl.appendChild(row);
    }
    for (const b of avail.buildings) {
      const row = document.createElement('div');
      row.className = 'modal-item';
      row.innerHTML = `<span><strong>${b.name}</strong> (${b.cost} Prod) — ${b.description}</span>`;
      const btn = document.createElement('button');
      btn.className = 'hud-btn';
      btn.textContent = 'Build';
      btn.addEventListener('click', () => {
        this.actions.dispatch({ type: 'SET_PRODUCTION', cityId: city.id, kind: 'building', id: b.id });
      });
      row.appendChild(btn);
      this.cityBuildListEl.appendChild(row);
    }
  }
}
