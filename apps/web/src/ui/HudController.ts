import { CartographyDropdown, type Choice } from './CartographyDropdown.js';
import { VictoryPanel } from './VictoryPanel.js';
import { AdvisorCouncil } from './AdvisorCouncil.js';
import { CodexModal } from './CodexModal.js';
import { TechTreeModal } from './TechTreeModal.js';
import { unitPortrait } from './unitArt.js';
import { nextReadyUnit, unitStatus } from './unitSelection.js';
import { art, eras } from './codexEntries.js';
import {
  CIVS_BY_ID,
  RESOURCE_LIST,
  BUILDINGS_BY_ID,
  TECHS_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import {
  getAvailableTechs,
  availableResource,
  canEmbark,
  getMoveGroup,
  healingPerTurn,
  canDisembark,
  getNeighbors8,
  relationshipFactors,
  relation,
  calculateRushBuyCost,
  computeCityYields,
  computeEmpireIncome,
  getAvailableBuilds,
  isProductionAvailable,
  researchCost,
  getProductionItemCost,
  type GameCommand,
  type GameState,
  type GridCoord,
  type SimEvent,
} from '@meridian/sim-core';
import type { HoverInfo, MoveMode } from '../renderer/IsoMapView.js';

function medal(set: string, id: string, label = ''): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'medal';
  image.alt = label;
  image.src = art(set, id);
  return image;
}
function yieldMedal(id: string, label: string, value: string | number) {
  const stat = document.createElement('span');
  stat.className = 'yield-stat';
  stat.dataset.tip = label;
  stat.append(medal('icons', id, label + ' '), String(value));
  return stat;
}

function meter(label: string, value: number, max: number) {
  const bar = document.createElement('progress');
  bar.setAttribute('aria-label', label);
  bar.max = max;
  bar.value = value;
  return bar;
}

export interface HudActions {
  dispatch: (cmd: GameCommand) => SimEvent[] | undefined;
  onSelectUnit: (unitId: string | null, centerPos?: GridCoord) => void;
  onToggleMove: (group?: boolean) => void;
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
  private readonly council: AdvisorCouncil;

  private readonly turnEl = document.getElementById('hud-turn')!;
  private readonly goldEl = document.getElementById('hud-gold')!;
  private readonly scienceEl = document.getElementById('hud-science')!;
  private readonly techBtn = document.getElementById('btn-tech')!;
  private readonly nextUnitBtn = document.getElementById('btn-next-unit')!;
  private readonly endTurnBtn = document.getElementById('btn-end-turn')!;
  private readonly tileReadout = document.getElementById('tile-readout')!;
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
  private readonly unitStatusEl = document.getElementById('unit-status')!;
  private readonly unitPositionEl = document.getElementById('unit-position')!;
  private readonly stackTabsEl = document.getElementById('stack-tabs')!;
  private readonly stackTrigger = document.querySelector<HTMLButtonElement>('#stack-trigger')!;
  private readonly roster = document.getElementById('stack-roster')!;
  private readonly moveGroupBtn = document.getElementById('btn-move-group')!;
  private readonly openCityBtn = document.getElementById('btn-open-city')!;
  private readonly formArmyBtn = document.getElementById('btn-form-army')!;
  private readonly foundCityBtn = document.getElementById('btn-found-city')!;
  private readonly moveBtn = document.getElementById('btn-move')!;
  private readonly restBtn = document.querySelector<HTMLButtonElement>('#btn-rest')!;
  private readonly fortifyBtn = document.getElementById('btn-fortify')!;

  private readonly victory = new VictoryPanel(
    () => this.state,
    () => this.actions.dispatch({ type: 'LAUNCH_SPACESHIP', civId: this.human.id }),
    () => this.actions.onNewGame(),
  );
  private readonly techTree = new TechTreeModal(
    (civId, techId) => this.actions.dispatch({ type: 'SELECT_TECH', civId, techId }),
    (key) => this.codex.open(key),
  );
  private readonly cityModal = document.querySelector<HTMLDialogElement>('#city-modal')!;
  private readonly cityNameEl = document.getElementById('city-name')!;
  private readonly cityPopulationEl = document.getElementById('city-population')!;
  private readonly cityYieldsEl = document.getElementById('city-yields')!;
  private readonly cityActiveProdEl = document.getElementById('city-active-prod')!;
  private readonly rushBuyBtn = document.getElementById('btn-rush-buy')!;
  private readonly cityBuildListEl = document.getElementById('city-build-list')!;
  private toastTimer = 0;
  private readonly toastEl = document.getElementById('hud-toast')!;

  constructor(initialState: GameState, actions: HudActions, private readonly codex: CodexModal) {
    this.state = initialState;
    this.actions = actions;
    this.council = new AdvisorCouncil(actions.dispatch, () => this.state, destination => {
      if (destination === 'research') this.techTree.open(this.state);
      else if (destination === 'diplomacy') {
        const dip = document.getElementById('btn-diplomacy')!;
        if (dip.getAttribute('aria-expanded') !== 'true') dip.click();
        document.getElementById('dip-close')!.focus();
      } else if ('cityId' in destination) {
        const city = this.state.cities[destination.cityId];
        if (city) {
          this.actions.onSelectUnit(null, city.pos);
          this.openCityModal(city.id);
        }
      } else {
        const unit = this.state.units[destination.unitId];
        if (unit) this.actions.onSelectUnit(unit.id, unit.pos);
      }
    });
    this.updateMoveMode(false);
    this.bindEvents();
  }

  private get human() {
    return this.state.civs.find((c) => c.isHuman)!;
  }

  setState(state: GameState, selectedUnitId: string | null, events: SimEvent[] = []): void {
    if (state !== this.state || selectedUnitId !== this.selectedUnitId) this.roster.hidePopover();
    this.state = state;
    this.selectedUnitId = selectedUnitId;
    this.render();
    this.renderAlerts();
    this.council.refresh();
    this.showEventToast(events);
  }

  private alertsState?: GameState;
  private renderAlerts() {
    if (this.alertsState === this.state) return;
    this.alertsState = this.state;
    const nav = document.getElementById('turn-alerts')!;
    nav.replaceChildren();
    if (this.state.winner || !this.state.civs[this.state.activeCivIndex]?.isHuman) return;
    const add = (label: string, action: () => void) => {
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = action;
      nav.append(button);
    };
    if (!this.human.activeTechId && getAvailableTechs(this.state, this.human.id).length)
      add('Choose tech', () => this.techTree.open(this.state));
    for (const city of Object.values(this.state.cities).filter(
      (c) => c.ownerCivId === this.human.id,
    )) {
      const visit = () => {
        this.actions.onSelectUnit(null, city.pos);
        this.openCityModal(city.id);
      };
      if (!city.productionQueue.length) add(city.name + ' · City idle', visit);
      if ((city.loyaltyLoss ?? 0) > 0) add(city.name + ' · Loyalty falling', visit);
    }
    const stacks = new Map<string, number>();
    for (const u of Object.values(this.state.units)) {
      if (
        u.ownerCivId !== this.human.id ||
        u.isArmy ||
        u.resting ||
        u.transportId ||
        u.cargoUnitIds.length ||
        !UNITS_BY_ID[u.typeId]!.attack
      )
        continue;
      const key = [u.pos.x, u.pos.y, u.typeId].join(',');
      const size = (stacks.get(key) ?? 0) + 1;
      stacks.set(key, size);
      if (size === 3)
        add(UNITS_BY_ID[u.typeId]!.name + ' · Army ready to merge', () =>
          this.actions.onSelectUnit(u.id, u.pos),
        );
    }
  }
  openCityModal(cityId: string): void {
    this.openCityId = cityId;
    if (!this.cityModal.open) this.cityModal.showModal();
    this.renderCityModal();
  }

  updateHover(info: HoverInfo | null): void {
    this.tileReadout.toggleAttribute('data-empty', !info);
    if (!info) {
      this.coordEl.textContent = '(—, —)';
      this.terrainEl.textContent = 'Uncharted';
      this.yieldsEl.textContent = '—';
      delete this.yieldsEl.dataset.values;
      this.featureRowEl.classList.add('hidden');
      this.combatPanel.classList.add('hidden');
      return;
    }
    this.coordEl.textContent = `(${info.x}, ${info.y})`;
    this.terrainEl.textContent = info.terrainName;
    const signature = [info.food, info.prod, info.trade].join('/');
    if (this.yieldsEl.dataset.values !== signature) {
      this.yieldsEl.replaceChildren(
        yieldMedal('food', 'Food', info.food),
        yieldMedal('production', 'Production', info.prod),
        yieldMedal('gold', 'Trade', info.trade),
      );
      this.yieldsEl.dataset.values = signature;
    }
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

  updateMoveMode(mode: MoveMode): void {
    this.moveBtn.setAttribute('aria-pressed', String(Boolean(mode)));
    this.moveBtn.replaceChildren(medal('actions', mode === 'group' ? 'move_stack' : 'attack'),
      mode === 'group' ? 'Cancel group move' : mode ? 'Choose destination…' : 'Move / attack');
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (unit) this.unitPositionEl.textContent = mode === 'group'
      ? `Choose a highlighted tile for ${getMoveGroup(this.state, unit).length} units`
      : `Tile (${unit.pos.x}, ${unit.pos.y})`;
  }

  updateZoom(zoom: number): void {
    this.zoomEl.textContent = `${zoom.toFixed(2)}x`;
  }

  setBusy(busy: boolean) {
    this.endTurnBtn.toggleAttribute('disabled', busy || Boolean(this.state.winner));
    for (const button of document.querySelectorAll<HTMLButtonElement>('#endgame button'))
      button.disabled = busy;
  }

  showToast(msg: string): void {
    if (document.querySelector<HTMLDialogElement>('#endgame')!.open) {
      document.getElementById('endgame-status')!.textContent = msg;
      return;
    }
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 4500);
  }

  private showEventToast(events: SimEvent[]): void {
    const advance = events.find((e) => e.type === 'ERA_ADVANCED' && e.civId === this.human.id);
    if (advance?.type === 'ERA_ADVANCED') {
      this.showToast('Welcome to the ' + eras[advance.era - 1] + ' Era!');
      return;
    }
    for (const ev of events) {
      if (ev.type === 'GLOBAL_ALERT') {
        const civ = this.state.civs.find((c) => c.id === ev.civId)!;
        this.showToast(
          CIVS_BY_ID[civ.templateId]!.name +
            (ev.project === 'spaceship'
              ? ' launched a spaceship. Arrival on turn '
              : ' began the World Bank. Completion on turn ') +
            ev.turn +
            '.',
        );
      } else if (ev.type === 'CITY_FLIPPED')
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
          ev.attackerWon
            ? 'Victory in combat!'
            : ev.withdrew
              ? 'Cavalry withdrew!'
              : 'Unit defeated!',
        );
      } else if (ev.type === 'UNIT_REST_CHANGED') {
        const unit = this.state.units[ev.unitId];
        if (unit?.ownerCivId === this.human.id) {
          const name = UNITS_BY_ID[unit.typeId]!.name;
          if (ev.resting) this.showToast(`${name} resting until healed`);
          else if (unit.hp === unit.maxHp) this.showToast(`${name} fully healed`);
        }
      } else if (ev.type === 'COMMAND_REJECTED') {
        this.showToast(ev.reason);
      }
    }
  }

  private bindEvents(): void {
    const drawer = document.getElementById('diplomacy')!;
    const toggle = document.getElementById('btn-diplomacy')!;
    const close = () => {
      if (drawer.classList.contains('hidden')) return;
      drawer.classList.add('hidden');
      drawer.dispatchEvent(new Event('close'));
      toggle.setAttribute('aria-expanded', 'false');
      (toggle.getClientRects().length ? toggle : document.getElementById('btn-actions'))?.focus();
    };
    toggle.onclick = () => {
      if (!drawer.classList.contains('hidden')) return close();
      this.victory.close();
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
    document.getElementById('endgame-load')!.onclick = () => this.actions.onLoad();
    document.getElementById('btn-load')!.addEventListener('click', () => this.actions.onLoad());

    this.nextUnitBtn.addEventListener('click', () => {
      const next = nextReadyUnit(this.state, this.selectedUnitId);
      if (next) this.actions.onSelectUnit(next.id, next.pos);
    });

    this.techBtn.addEventListener('click', () => this.techTree.open(this.state));
    document.getElementById('btn-close-city')!.onclick = () => this.cityModal.close();
    this.cityModal.onclose = () => {
      this.openCityId = null;
    };
    this.cityModal.onclick = (e) => {
      if (e.target === this.cityModal) this.cityModal.close();
    };

    this.openCityBtn.addEventListener('click', () => {
      const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
      if (!unit) return;
      const city = Object.values(this.state.cities).find(
        (c) => c.ownerCivId === this.human.id && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y,
      );
      if (city) this.openCityModal(city.id);
    });

    const placeRoster = () => {
      if (!this.roster.matches(':popover-open')) return;
      const rect = this.stackTrigger.getBoundingClientRect();
      this.roster.style.left = Math.max(8, Math.min(rect.left, innerWidth - this.roster.offsetWidth - 8)) + 'px';
      this.roster.style.bottom = Math.max(8, innerHeight - rect.top + 4) + 'px';
      this.roster.style.maxHeight = Math.max(0, rect.top - 12) + 'px';
    };
    this.roster.addEventListener('toggle', placeRoster);
    window.addEventListener('resize', placeRoster);
    this.moveGroupBtn.addEventListener('click', () => {
      this.roster.hidePopover();
      this.actions.onToggleMove(true);
      document.querySelector<HTMLCanvasElement>('#app canvas')?.focus({ preventScroll: true });
    });
    this.moveBtn.addEventListener('click', () => this.actions.onToggleMove());
    this.restBtn.addEventListener('click', () => {
      const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
      if (unit) this.actions.dispatch({ type: unit.resting ? 'WAKE_UNIT' : 'REST_UNIT', unitId: unit.id });
    });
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

    const cityFocus = document.querySelector<CartographyDropdown>('#city-focus')!;
    cityFocus.configure('City focus', [
      ['balanced', 'Balanced'],
      ['food', 'Food'],
      ['production', 'Production'],
      ['trade', 'Trade'],
    ]);
    cityFocus.onchange = () => {
      if (this.openCityId)
        this.actions.dispatch({
          type: 'SET_CITY_FOCUS',
          cityId: this.openCityId,
          focus: cityFocus.value as 'balanced' | 'food' | 'production' | 'trade',
        });
    };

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
    const previous = section.querySelector<CartographyDropdown>('cartography-dropdown')?.value;
    const picker = new CartographyDropdown().configure(
      'Civilization',
      met.map((c) => [c.id, CIVS_BY_ID[c.templateId]!.name]),
      previous,
    );
    picker.onchange = () => {
      this.renderDiplomacy();
      section.querySelector<CartographyDropdown>('cartography-dropdown')?.trigger.focus();
    };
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
    action.append(
      war ? medal('icons', 'diplomacy') : medal('actions', 'attack'),
      war ? 'Propose Peace' : 'Declare War',
    );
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
    const resources: Choice[] = [];
    for (const res of RESOURCE_LIST.filter((r) => r.category !== 'bonus'))
      for (const buy of [true, false]) {
        const seller = buy ? rival : human,
          buyer = buy ? human : rival;
        if (availableResource(this.state, seller.id, res.id, false) < 1 || buyer.gold < 1) continue;
        resources.push([(buy ? 'buy/' : 'sell/') + res.id, (buy ? 'Buy ' : 'Sell ') + res.name]);
      }
    if (!resources.length) return;
    const offers = new CartographyDropdown().configure('Trade resource', resources);
    const trade = document.createElement('form');
    const gold = document.createElement('input');
    gold.id = 'trade-price';
    gold.type = 'number';
    gold.min = '1';
    gold.value = '5';
    gold.required = true;
    gold.setAttribute('aria-label', 'Gold price');
    const limitPrice = () => {
      gold.max = String(offers.value.startsWith('buy/') ? human.gold : rival.gold);
      gold.value = String(Math.min(Number(gold.max), Math.max(1, gold.valueAsNumber || 1)));
      if (gold.hasAttribute('aria-invalid')) gold.dispatchEvent(new Event('input', {bubbles:true}));
    };
    offers.onchange = limitPrice;
    limitPrice();
    const price = document.createElement('label');
    price.append(medal('icons', 'gold', 'Gold price'), gold);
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
    const human = this.human;
    this.turnEl.textContent = String(this.state.turn);
    this.victory.render();
    const income = computeEmpireIncome(this.state, human);
    this.goldEl.textContent = `${human.gold} (${income.gold >= 0 ? '+' : '−'}${Math.abs(income.gold)}/turn)`;
    this.scienceEl.textContent = `+${income.science}/turn`;

    if (human.activeTechId) {
      const tech = TECHS_BY_ID[human.activeTechId];
      this.techBtn.replaceChildren(
        medal('techs', human.activeTechId),
        `${tech?.name ?? human.activeTechId} · ${human.techProgress}/${tech ? researchCost(human, tech, this.state) : '?'}`,
      );
    } else {
      this.techBtn.replaceChildren(medal('codex', 'cat_techs'), 'Research');
    }

    this.techBtn.dataset.tip = this.techBtn.textContent?.trim() ?? 'Research';
    this.techTree.render(this.state);
    const ready = nextReadyUnit(this.state, this.selectedUnitId);
    this.nextUnitBtn.classList.toggle('hidden', !ready);
    this.endTurnBtn.classList.toggle('hud-btn-ready', !ready && this.state.civs[this.state.activeCivIndex]?.isHuman === true);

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
    const status = unitStatus(unit);
    this.unitStatusEl.textContent = status === 'Ready' ? 'Ready for orders' : status;
    this.unitPositionEl.textContent = `Tile (${unit.pos.x}, ${unit.pos.y})`;
    this.unitThumb.src = unitPortrait(unit.typeId, unit.isArmy);
    this.unitThumb.alt = '';
    this.unitNameEl.textContent = `${def?.name ?? unit.typeId}${unit.isArmy ? ' Army' : ''}`;
    this.unitStatsEl.textContent = `HP ${unit.hp}/${unit.maxHp} • Moves ${Number(unit.movesLeft.toFixed(2))} • Atk ${def?.attack ?? 0}/Def ${def?.defense ?? 0}`;

    const stack = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === unit.ownerCivId && u.pos.x === unit.pos.x && u.pos.y === unit.pos.y,
    );
    this.stackTrigger.hidden = stack.length < 2;
    this.stackTrigger.textContent = `${stack.length} units here`;
    this.stackTabsEl.replaceChildren();
    if (stack.length > 1) {
      for (const u of stack) {
        const row = document.createElement('button');
        row.type = 'button';
        row.setAttribute('aria-pressed', String(u.id === unit.id));
        const portrait = document.createElement('img');
        portrait.src = unitPortrait(u.typeId, u.isArmy);
        portrait.alt = '';
        const name = UNITS_BY_ID[u.typeId]?.name ?? u.typeId;
        const detail = document.createElement('small');
        detail.textContent = `${unitStatus(u)} · ${u.hp}/${u.maxHp} HP`;
        row.append(portrait, name + (u.isArmy ? ' Army' : ''), detail);
        row.onclick = () => {
          this.roster.hidePopover();
          this.actions.onSelectUnit(u.id);
          this.stackTrigger.focus();
        };
        this.stackTabsEl.append(row);
      }
      const count = getMoveGroup(this.state, unit).length;
      this.moveGroupBtn.hidden = count < 2;
      this.moveGroupBtn.querySelector('span')!.textContent = `Move ${count} units together`;
    }

    const onFriendlyCity = Object.values(this.state.cities).some(
      (c) => c.ownerCivId === this.human.id && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y,
    );
    this.openCityBtn.classList.toggle('hidden', !onFriendlyCity);

    const orders = document.getElementById('transport-orders')!;
    orders.replaceChildren();
    const add = (label: string, cmd: GameCommand) => {
      const b = document.createElement('button');
      b.className = 'hud-btn';
      b.textContent = label;
      b.onclick = () => this.actions.dispatch(cmd);
      orders.append(b);
    };
    if (unit.transportId) {
      const { width, height } = this.state.map;
      for (const target of [unit.pos, ...getNeighbors8(unit.pos, width, height)]) {
        if (!canDisembark(this.state, unit, target)) continue;
        add('Land at ' + target.x + ', ' + target.y, {
          type: 'DISEMBARK',
          unitId: unit.id,
          target,
        });
      }
    } else if (def?.domain === 'land' && unit.movesLeft) {
      for (const ship of Object.values(this.state.units)) {
        if (canEmbark(this.state, unit, ship))
          add('Board ' + UNITS_BY_ID[ship.typeId]!.name + ' at ' + ship.pos.x + ', ' + ship.pos.y, {
            type: 'EMBARK',
            unitId: unit.id,
            shipId: ship.id,
          });
      }
    }
    const unavailable = Boolean(unit.transportId || unit.resting);
    this.moveBtn.classList.toggle('hidden', unavailable);
    this.fortifyBtn.classList.toggle('hidden', unavailable);
    this.restBtn.hidden = Boolean(unit.transportId) || unit.hp >= unit.maxHp;
    if (!this.restBtn.hidden) {
      const rate = healingPerTurn(this.state, unit, true);
      const hint = unit.resting ? 'End rest early. Spent movement stays spent.'
        : `Spend remaining movement to recover ${rate} HP per turn here until fully healed. Rest gives no fortification bonus.`;
      this.restBtn.disabled = !unit.resting && unit.movesLeft <= 0;
      this.restBtn.querySelector('span')!.textContent = unit.resting ? 'Wake' : `Rest (+${rate} HP)`;
      this.restBtn.dataset.tip = hint;
      this.restBtn.setAttribute('aria-description', hint);
      if (unit.resting) this.unitStatusEl.textContent = `Resting · +${rate} HP/turn`;
    }
    const matchingCount = stack.filter(
      (u) => !u.resting && !u.transportId && !u.cargoUnitIds.length && u.typeId === unit.typeId && !u.isArmy,
    ).length;
    this.formArmyBtn.classList.toggle('hidden', Boolean(unit.resting) || matchingCount < 3 || (def?.attack ?? 0) <= 0);
    this.foundCityBtn.classList.toggle(
      'hidden',
      unit.typeId !== 'settler' || unavailable,
    );
  }

  private renderCityModal(): void {
    if (!this.openCityId) return;
    const city = this.state.cities[this.openCityId];
    if (!city || city.ownerCivId !== this.state.civs.find((c) => c.isHuman)?.id) {
      this.cityModal.close();
      return;
    }
    const civ = this.state.civs.find((c) => c.id === city.ownerCivId)!;
    const yields = computeCityYields(this.state, city);
    this.cityNameEl.textContent = city.name;
    this.cityPopulationEl.textContent = String(city.population);
    this.cityPopulationEl.parentElement!.style.setProperty('--civ-color', CIVS_BY_ID[civ.templateId]?.color ?? '#a54e39');
    const loyalty = document.createElement('span');
    loyalty.className = 'yield-stat';
    loyalty.dataset.tip = 'Loyalty';
    if ((city.loyaltyLoss ?? 0) > 0) loyalty.append(medal('actions', 'loyalty_warn', 'Falling '));
    loyalty.append('Loyalty ' + city.loyalty + '/100', meter('City loyalty', city.loyalty, 100));
    this.cityYieldsEl.replaceChildren(
      yieldMedal(
        'food',
        'Food (net)',
        yields.food + ' (' + (yields.netFood >= 0 ? '+' : '') + yields.netFood + ')',
      ),
      yieldMedal('production', 'Production', yields.prod),
      yieldMedal('gold', 'Net gold', yields.gold),
      yieldMedal('science', 'Science', yields.science),
      yieldMedal('culture', 'Culture', yields.culture),
      yieldMedal('happiness', 'Happy citizen capacity', yields.happyCap),
      loyalty,
    );

    const avail = getAvailableBuilds(this.state, city);
    const active = city.productionQueue[0];
    if (active) {
      const cost = getProductionItemCost(active.kind, active.id, civ);
      const name =
        active.kind === 'unit' ? UNITS_BY_ID[active.id]?.name : BUILDINGS_BY_ID[active.id]?.name;
      const rushGold = calculateRushBuyCost(
        cost,
        city.productionProgress,
        active.kind === 'unit' && civ.era === 4
          ? CIVS_BY_ID[civ.templateId]?.effects.unitRushDiscount
          : 0,
      );
      this.cityActiveProdEl.textContent = `Producing: ${name ?? active.id} (${city.productionProgress}/${cost})`;
      this.cityActiveProdEl.append(meter('City production', city.productionProgress, cost));
      this.rushBuyBtn.replaceChildren(
        medal('actions', 'rush_buy'),
        'Rush buy ',
        yieldMedal('gold', 'Gold', rushGold),
      );
      const treasury = civ.gold;
      const rush = this.rushBuyBtn as HTMLButtonElement;
      let reason = '';
      if (active.kind === 'wonder') reason = 'Wonders cannot be rushed';
      else if (!isProductionAvailable(avail, active)) reason = 'Production requirements are no longer met';
      else if (treasury < rushGold) reason = `Requires ${rushGold} gold. Treasury: ${treasury}.`;
      rush.disabled = !!reason;
      rush.dataset.tip = reason;
      rush.setAttribute('aria-description', rush.dataset.tip);
      this.rushBuyBtn.classList.remove('hidden');
    } else {
      this.cityActiveProdEl.textContent = 'No active production';
      this.rushBuyBtn.classList.add('hidden');
    }

    this.cityModal.querySelector<CartographyDropdown>('#city-focus')!.value = city.focus;
    const previous = (document.activeElement as HTMLElement | null)?.dataset.build;
    this.cityBuildListEl.replaceChildren();
    for (const item of [...avail.units, ...avail.buildings]) {
      const kind = 'attack' in item ? 'unit' : item.kind === 'building' ? 'building' : 'wonder';
      const row = document.createElement('div');
      row.className = 'modal-item';
      const info = document.createElement('span'),
        name = document.createElement('strong');
      name.textContent = item.name;
      info.append(
        name,
        ' · ',
        item.id === 'world_bank'
          ? '5 turns'
          : yieldMedal('production', 'Production', getProductionItemCost(kind, item.id, civ)),
        ' · ',
        'attack' in item
          ? `Attack ${item.attack}, defense ${item.defense}, moves ${item.move}`
          : item.description,
      );
      const btn = document.createElement('button');
      btn.className = 'hud-btn';
      btn.dataset.build = item.id;
      btn.textContent = city.productionQueue[0]?.id === item.id ? 'Queued' : 'Build';
      btn.setAttribute('aria-label', btn.textContent + ' ' + item.name);
      btn.onclick = () =>
        this.actions.dispatch({ type: 'SET_PRODUCTION', cityId: city.id, kind, id: item.id });
      row.append(info, btn);
      this.cityBuildListEl.append(row);
      if (item.id === previous) btn.focus({ preventScroll: true });
    }
  }
}
