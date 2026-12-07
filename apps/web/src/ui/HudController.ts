import './hudLayout.css';
import { missingSupply } from './productionSupply.js';
import { orderName } from './cityPlanning.js';
import { MapOrders } from './MapOrders.js';
import { recentReports, renderTurnReport } from './turnReport.js';
import { campaignDate } from './campaignYear.js';
import { CityOverview } from './CityOverview.js';
import { CityScreen } from './CityScreen.js';
import { cityOutlook, frontierClaims } from './loyaltySurvey.js';
import { wartimeOpponents } from './majorEvents.js';
import { DiplomacyScreen } from './DiplomacyScreen.js';
import { VictoryPanel } from './VictoryPanel.js';
import { AdvisorCouncil } from './AdvisorCouncil.js';
import { TechTreeModal } from './TechTreeModal.js';
import { unitPortrait } from './unitArt.js';
import { settlementSurvey } from './settlementSurvey.js';
import { awaitsOrders, describeRefit, foundingSettler, nextReadyUnit, oceanResearch, unitStatus } from './unitSelection.js';
import { art } from './codexEntries.js';
import { combatGround } from './combatGround.js';
import { playerCombatants } from './combatParticipants.js';
import { codexBook, codexLink } from './codexLinks.js';
import {
  BALANCE,
  CIVS_BY_ID,
  TECHS_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import {
  armyCandidates,
  getAvailableTechs,
  caravanDestinations,
  growthPlots,
  canEmbark,
  isCoastEmbarked,
  isCombatUnit,
  getMoveGroup,
  healingPerTurn,
  unitUpgrade,
  unitUpgradeRoster,
  isEliminated,
  knowsCity,
  canDisembark,
  getNeighbors8,
  computeEmpireIncome,
  researchCost,
  type GameCommand,
  type GameState,
  type GridCoord,
  type SimEvent,
} from '@meridian/sim-core';
import type { CombatReadout, HoverInfo, MoveMode } from '../renderer/IsoMapView.js';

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
  const icon = document.createElement('img');
  icon.className = 'medal';
  icon.src = '/assets/ui/yields/' + id + '.webp';
  icon.alt = label + ' ';
  stat.append(icon, String(value));
  return stat;
}

interface TurnChoice {
  icon: string;
  label: string;
  detail: string;
  visit: () => void;
}

export interface HudActions {
  locate: (pos: GridCoord) => () => void;
  history: () => import('./eventHistory.js').HistoryEntry[];
  takeSharedRecap?: () => import('./eventHistory.js').HistoryEntry[];
  onReviewUpgrades: () => void;
  campaignKey: () => string;
  onLoyaltySurvey:(cityId:string)=>void;
  dispatch: (cmd: GameCommand) => SimEvent[] | undefined;
  onSelectUnit: (unitId: string | null, centerPos?: GridCoord) => void;
  onToggleMove: (group?: boolean) => void;
  onToggleAttack: () => void;
  onEndTurn: (continueConquest?: boolean) => void;
  onSave: () => void;
  onLoad: () => void;
  onNewGame: () => void;
}

export class HudController {
  private state: GameState;
  private selectedUnitId: string | null = null;
  readonly mapOrders: MapOrders;
  private readonly cities: CityScreen;
  private readonly cityOverview: CityOverview;
  private readonly diplomacy: DiplomacyScreen;
  private readonly actions: HudActions;
  private readonly council: AdvisorCouncil;

  private readonly yearEl = document.getElementById('hud-year')!;
  private readonly turnEl = document.getElementById('hud-turn')!;
  private readonly goldEl = document.getElementById('hud-gold')!;
  private readonly scienceEl = document.getElementById('hud-science')!;
  private readonly inboxBtn = document.querySelector<HTMLButtonElement>('#btn-diplomacy-inbox')!;
  private readonly techBtn = document.getElementById('btn-tech')!;
  private readonly endTurnBtn = document.querySelector<HTMLButtonElement>('#btn-end-turn')!;
  private busy = false;
  private readonly tileReadout = document.getElementById('tile-readout')!;
  private readonly coordEl = document.getElementById('hud-coord')!;
  private readonly terrainEl = document.getElementById('hud-terrain')!;
  private readonly yieldsEl = document.getElementById('hud-yields')!;
  private readonly forcesRow = document.getElementById('hud-forces-row')!;
  private readonly forcesEl = document.getElementById('hud-forces')!;
  private readonly featureRowEl = document.getElementById('hud-feature-row')!;
  private readonly featureEl = document.getElementById('hud-feature')!;
  private readonly zoomEl = document.getElementById('hud-zoom')!;

  private readonly combatPanel = document.getElementById('combat-preview')!;
  private readonly combatWinEl = document.getElementById('combat-win')!;
  private readonly fireButton = document.querySelector<HTMLButtonElement>('#combat-fire')!;
  private readonly combatContext = document.getElementById('combat-context')!;
  private readonly combatGroundArt = document.querySelector<HTMLImageElement>('#combat-ground-art')!;
  private readonly combatGroundName = document.getElementById('combat-ground-name')!;
  private readonly combatGroundEffect = document.getElementById('combat-ground-effect')!;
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
  private readonly foundCityBtn = document.querySelector<HTMLButtonElement>('#btn-found-city')!;
  private readonly moveBtn = document.getElementById('btn-move')!;
  private readonly attackBtn = document.querySelector<HTMLButtonElement>('#btn-attack')!;
  private readonly upgradeBtn = document.querySelector<HTMLButtonElement>('#btn-upgrade')!;
  private readonly autoExploreBtn = document.querySelector<HTMLButtonElement>('#btn-auto-explore')!;
  private readonly cancelRoute = document.getElementById('btn-cancel-route')!;
  private readonly skipBtn = document.querySelector<HTMLButtonElement>('#btn-skip-unit')!;
  private readonly restBtn = document.querySelector<HTMLButtonElement>('#btn-rest')!;
  private readonly fortifyBtn = document.getElementById('btn-fortify')!;

  private readonly victory = new VictoryPanel(
    () => this.state,
    () => this.actions.dispatch({ type: 'LAUNCH_SPACESHIP', civId: this.human.id }),
    () => this.actions.onNewGame(),
    () => this.actions.onEndTurn(true),
    () => this.actions.campaignKey(),
    pos => this.actions.onSelectUnit(null, pos),
    (cityId, itemId) => this.cities.reviewProduction(cityId, itemId),
    () => this.council.open(true),
    () => this.actions.history(),
    governmentId => this.actions.dispatch({ type: 'ADOPT_GOVERNMENT', civId: this.human.id, governmentId }),
  );
  private readonly techTree = new TechTreeModal(
    (civId, techId) => !!this.actions.dispatch({ type: 'SELECT_TECH', civId, techId })?.some(e => e.type === 'TECH_SELECTED'),
    (civId, governmentId) => this.actions.dispatch({ type: 'ADOPT_GOVERNMENT', civId, governmentId }),
  );
  private toastTimer = 0;
  private readonly toastEl = document.getElementById('hud-toast')!;

  constructor(initialState: GameState, actions: HudActions) {
    this.state = initialState;
    this.actions = actions;
    this.diplomacy = new DiplomacyScreen(() => this.state, actions.history, actions.dispatch, pos => actions.onSelectUnit(null, pos));
    document.getElementById('btn-diplomacy')!.onclick = () => {
      this.victory.close();
      this.diplomacy.open();
    };
    this.inboxBtn.onclick = () => {
      this.victory.close();
      this.diplomacy.openInbox();
    };
    const showMap = (pos: GridCoord) => {
      this.deferredPrompt = false;
      if (this.decisions.open) this.decisions.close();
      actions.onSelectUnit(null,pos);
      document.querySelector<HTMLElement>('#app canvas')?.focus({preventScroll:true});
    };
    this.cities = new CityScreen(actions.dispatch, () => this.state,(home,target)=>{
      this.deferredPrompt=false;
      if (this.decisions.open) this.decisions.close();
      actions.onSelectUnit(null);
      actions.onLoyaltySurvey(target.id);
      const key=document.getElementById('loyalty-key')!;
      key.hidden=false;
      document.getElementById('loyalty-map-title')!.textContent='Claims around '+target.name;
      document.getElementById('loyalty-map-claims')!.replaceChildren(...frontierClaims(this.state,target).map(g=>{
        const li = document.createElement('li');
        const name = !g.source && g.nation ? g.nation + ' · unidentified' : g.name;
        li.textContent = g.mark + ' · ' + name + ' (' + g.plots.length + ')';
        return li;
      }));
      const back=document.getElementById('loyalty-return')!;
      back.onclick=()=>{this.closeSurvey();this.cities.open(home.id,'loyalty');};
      document.getElementById('loyalty-done')!.onclick=()=>{this.closeSurvey();document.querySelector<HTMLElement>('#app canvas')?.focus();};
      back.focus({preventScroll:true});
    }, showMap, (partner,resource) => this.diplomacy.openTradeFor(partner,resource));
    this.mapOrders = new MapOrders(() => this.state, actions.dispatch, {
      openWorkshop: cityId => this.cities.open(cityId, 'production'),
      openTree: () => this.techTree.open(this.state, !this.human.activeTechId),
      locate: actions.locate,
      negotiate: (partner, resource) => this.diplomacy.openTradeFor(partner, resource),
    });
    this.cityOverview = new CityOverview(() => this.state, (cityId,page) => {
      this.actions.onSelectUnit(null,this.state.cities[cityId]!.pos);
      this.closeSurvey();
      if (page === 'production') { this.openCityModal(cityId); return; }
      this.cities.open(cityId,page);
      document.querySelector<HTMLButtonElement>('#city-modal [data-section="' + page + '"]')?.focus({preventScroll:true});
    });
    document.getElementById('city-all')!.onclick = () => {
      document.querySelector<HTMLDialogElement>('#city-modal')!.close();
      this.cityOverview.open();
    };
    this.council = new AdvisorCouncil(actions.dispatch, () => this.state, destination => {
      if (destination === 'research') {
        this.victory.close();
        this.mapOrders.openResearch(this.techBtn);
      }
      else if (destination === 'diplomacy') {
        this.victory.close();
        this.diplomacy.open();
      } else if ('cityId' in destination) {
        const city = this.state.cities[destination.cityId];
        if (city) {
          this.actions.onSelectUnit(null, city.pos);
          this.closeSurvey();
          this.cities.open(city.id, destination.section);
        }
      } else {
        const unit = this.state.units[destination.unitId];
        if (unit) this.actions.onSelectUnit(unit.id, unit.pos);
      }
    }, (path, source) => {
      this.victory.open(path,source);
      document.getElementById('victory-path-name')!.focus();
    }, action => {
      if (action.kind === 'research') {
        this.victory.close();
        this.mapOrders.openResearch(this.techBtn, {focusTech: action.techId});
      }
      else if (action.kind === 'production') this.cities.reviewProduction(action.cityId,action.itemId);
      else {
        const city = this.state.cities[action.cityId];
        if (city && knowsCity(this.human,city,this.state.map.width)) showMap(city.pos);
      }
    }, actions.history, actions.campaignKey);
    document.getElementById('decision-map')!.onclick = () => this.decisions.close();
    document.getElementById('decision-end')!.onclick = () => { this.decisions.close(); this.finishTurn(); };

    document.addEventListener('close', event => {
      if (event.target === this.decisions || !(event.target instanceof HTMLDialogElement)) return;
      if (this.decisions.open || this.deferredPrompt) this.promptDecisions(this.decisions.open || this.deferredPrompt);
    }, true);
    this.updateMoveMode(false);
    this.bindEvents();
  }

  private get human() {
    return this.state.civs.find((c) => c.isHuman)!;
  }

  setState(state: GameState, selectedUnitId: string | null, events: SimEvent[] = []): void {
    if (state !== this.state) this.closeSurvey();
    const before = this.state;
    if (state !== this.state || selectedUnitId !== this.selectedUnitId) this.roster.hidePopover();
    this.state = state;
    this.selectedUnitId = selectedUnitId;
    this.mapOrders.refresh();
    this.render();
    this.renderAlerts();
    this.council.refresh();
    this.showEventToast(events, before);
  }

  private readonly decisions = document.querySelector<HTMLDialogElement>('#turn-decisions')!;
  private closeSurvey() {
    const key=document.getElementById('loyalty-key')!;
    if (key.hidden) return;
    key.hidden=true;this.actions.onLoyaltySurvey('');
  }
  private deferredPrompt = false;


  private pendingChoices(fromTurnHub = false) {
    const opener = fromTurnHub ? this.endTurnBtn : undefined;
    const choices: TurnChoice[] = [];
    if (!this.human.activeTechId && Object.values(this.state.cities).some(c => c.ownerCivId === this.human.id)) {
      const count = getAvailableTechs(this.state, this.human.id).length;
      if (count) choices.push({ icon: 'science', label: 'Choose research',
        detail: this.state.turn === 1 ? 'Choose a discovery for your cities to study each turn.' :
            count === 1 ? '1 technology available' : count + ' technologies available',
        visit: () => this.mapOrders.openResearch(opener, {afterStart: fromTurnHub ? () => {
          const next = this.pendingChoices(true)[0];
          if (next?.icon === 'production') next.visit();
        } : undefined}) });
    }
    for (const city of Object.values(this.state.cities)) {
      if (city.ownerCivId !== this.human.id) continue;
      if (city.pendingImprovements && growthPlots(this.state, city).length) {
        choices.push({ icon: 'food', label: 'Choose a tile improvement', detail: city.name, visit: () => {
          this.actions.onSelectUnit(null, city.pos);
          this.cities.open(city.id, 'improvements');
        } });
      }
      if (city.productionQueue.length) continue;
      choices.push({ icon: 'production', label: 'Choose production', detail: city.name, visit: () => this.openCityModal(city.id, opener) });
    }
    return choices;
  }

  private optionalCityOrders() {
    const choices: TurnChoice[] = [];
    for (const city of Object.values(this.state.cities)) {
      if (city.ownerCivId !== this.human.id) continue;
      const order = city.productionQueue[0];
      if (order && missingSupply(this.state, this.human.id, order).length)
        choices.push({ icon: 'production', label: orderName(order) + ' needs supply', detail: city.name,
          visit: () => this.openCityModal(city.id) });
      if ((city.caravans ?? 0) > (city.tradeRoutes?.length ?? 0) && caravanDestinations(this.state, city).length)
        choices.push({ icon: 'gold', label: 'Assign caravan', detail: city.name, visit: () => {
          this.actions.onSelectUnit(null, city.pos);
          this.cities.open(city.id, 'trade');
        } });
    }
    return choices;
  }

  promptDecisions(review = false) {
    if (this.state.winner || !this.state.civs[this.state.activeCivIndex]?.isHuman || isEliminated(this.state, this.human)) return;
    if (!review && !this.actions.takeSharedRecap) return;
    if (document.querySelector('dialog[open]:not(#turn-decisions)')) {
      this.deferredPrompt = true;
      return;
    }
    this.deferredPrompt = false;
    const recap = this.actions.takeSharedRecap?.() ?? [];
    if (!review && !recap.length) return;
    const choices = this.pendingChoices();
    if (review) {
      const ready = Object.values(this.state.units).filter(u => u.ownerCivId === this.human.id && awaitsOrders(u));
      if (ready.length) choices.push({ icon: 'movement', label: 'Review units',
        detail: ready.length + (ready.length === 1 ? ' unit awaits orders.' : ' units await orders.'),
        visit: () => {
          this.decisions.close();
          this.actions.onSelectUnit(ready[0]!.id, ready[0]!.pos);
        } });
    }
    if (recap.length && (choices.length || recap.some(entry => !entry.passiveRecap))) {
      const section = document.createElement('section');
      section.id = 'decision-recap';
      const heading = document.createElement('h3');
      heading.textContent = this.state.turn === 1 ? 'Before your first turn' : 'Since your last turn';
      section.append(heading);
      for (const entry of recap.slice().reverse()) {
        const details = document.createElement('details'), title = document.createElement('summary'), body = document.createElement('p');
        title.textContent = entry.title;
        body.textContent = entry.body;
        details.append(title,body);
        section.append(details);
      }
      document.getElementById('decision-list')!.before(section);
      this.decisions.addEventListener('close', () => section.remove(), {once:true});
    }
    if (!review && !choices.length && !document.getElementById('decision-recap')) {
      if (this.decisions.open) this.decisions.close();
      return;
    }
    const report = this.decisions.querySelector<HTMLDetailsElement>('#decision-report')!;
    report.hidden = this.state.turn < 2 || !!this.actions.takeSharedRecap;
    report.open = false;
    report.ontoggle = null;
    if (!report.hidden) {
      const entries = recentReports(this.actions.history(), this.state.turn);
      report.querySelector('summary')!.textContent = 'Turn report · ' + entries.length + (entries.length === 1 ? ' event' : ' events');
      report.ontoggle = () => {
        if (report.open) {
          this.council.updateNews(true);
          report.querySelector('div')!.replaceChildren(renderTurnReport(this.state, entries, () => {
            this.decisions.close();
            this.openVictoryCounsel();
          }, id => { this.decisions.close(); this.openCityModal(id); }));
        }
      };
    }

    document.getElementById('decision-turn')!.textContent = 'Turn ' + this.state.turn;
    const list = document.getElementById('decision-list')!;
    const row = (choice: TurnChoice) => {
      const button = document.createElement('button');
      const label = document.createElement('strong'), detail = document.createElement('small');
      label.textContent = choice.label;
      detail.textContent = choice.detail;
      button.append(choice.icon === 'movement' ? medal('actions', 'move_stack') : medal('icons', choice.icon), label, detail);
      button.onclick = () => { this.decisions.close(); choice.visit(); };
      return button;
    };
    list.replaceChildren(...choices.map(row));
    if (review) {
      if (!choices.length) list.textContent = 'All orders given.';
      const optional = this.optionalCityOrders();
      const offers = this.diplomacy.actionableOffers.length;
      if (offers) optional.unshift({ icon: 'diplomacy', label: 'Open diplomacy inbox',
        detail: offers + (offers === 1 ? ' proposal waiting' : ' proposals waiting'), visit: () => this.inboxBtn.click() });
      if (optional.length) {
        const heading = document.createElement('h3');
        heading.textContent = 'Optional this turn';
        list.append(heading, ...optional.map(row));
      }
    }
    if (!this.decisions.open) this.decisions.showModal();
    list.querySelector('button')?.focus();
  }

  openVictoryCounsel() {
    this.council.open(true);
  }

  private alertsState?: GameState;
  private renderAlerts() {
    if (this.alertsState === this.state) return;
    this.alertsState = this.state;
    const nav = document.getElementById('turn-alerts')!;
    nav.replaceChildren();
    const cityBtn = document.getElementById('btn-city-overview') as HTMLButtonElement | null;
    if (this.state.winner || !this.state.civs[this.state.activeCivIndex]?.isHuman || isEliminated(this.state, this.human)) {
      if (cityBtn) cityBtn.hidden = true;
      return;
    }
    const cities = Object.values(this.state.cities).filter(city => city.ownerCivId === this.human.id);
    if (cityBtn) {
      cityBtn.hidden = !cities.length;
      cityBtn.textContent = 'Cities (' + cities.length + ')';
      cityBtn.onclick = () => this.cityOverview.open();
    }
    this.victory.addRivalAlerts(nav);
    const opponents = wartimeOpponents(this.state, this.human.id);
    if (opponents.length) {
      const warGroup = document.createElement('div');
      warGroup.className = 'alert-group alert-wars';
      for (const rival of opponents) {
        const alert = document.createElement('button');
        alert.type = 'button';
        alert.className = 'war-status';
        const icon = document.createElement('img');
        icon.className = 'war-icon';
        icon.src = '/assets/ui/actions/frames/attack.png';
        icon.alt = '';
        const text = document.createElement('span');
        text.textContent = 'At war with ' + CIVS_BY_ID[rival.templateId]!.name;
        alert.append(icon, text);
        alert.onclick = () => {
          this.victory.close();
          this.diplomacy.open(rival.id);
        };
        const row = document.createElement('div');
        row.className = 'codex-action-row';
        row.append(alert, codexBook('civs/' + rival.templateId));
        warGroup.append(row);
      }
      nav.append(warGroup);
    }
    const actionGroup = document.createElement('div');
    actionGroup.className = 'alert-group alert-actions';
    const add = (label: string, action: () => void) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = action;
      actionGroup.append(button);
      return button;
    };
    const refits = unitUpgradeRoster(this.state, this.human.id);
    if (refits.length) {
      const ready = refits.filter(order => !order.reason).length;
      const button = add(ready ? 'Unit upgrades · ' + ready + ' ready' : 'Review unit upgrades', this.actions.onReviewUpgrades);
      button.setAttribute('aria-haspopup','dialog');
      button.id = 'btn-review-upgrades';
      button.setAttribute('aria-controls','era-dispatch');
    }
    for (const choice of this.pendingChoices())
      add(choice.icon === 'science' ? 'Choose tech' : choice.detail +
        (choice.icon === 'food' ? ' · Choose improvement' : ' · City idle'), choice.visit);
    for (const city of cities) {
      const loss=cityOutlook(this.state,city).loss;
      if (loss || city.loyalty<100) add(city.name + (loss ? ' · Loyalty falling' : ' · Loyalty '+city.loyalty+'/100'), () => {
        this.actions.onSelectUnit(null,city.pos);this.cities.open(city.id,'loyalty');
      });
    }
    for (const choice of this.optionalCityOrders()) add(choice.detail + ' · ' + choice.label, choice.visit);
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
    if (actionGroup.childElementCount) nav.append(actionGroup);
  }
  openCityModal(cityId: string, opener?: HTMLElement): void {
    this.closeSurvey();
    const city = this.state.cities[cityId];
    if (!city || city.ownerCivId !== this.human.id) return;
    this.actions.onSelectUnit(null, city.pos);
    this.mapOrders.openCity(cityId, opener);
  }

  updateHover(info: HoverInfo | null): void {
    this.tileReadout.toggleAttribute('data-empty', !info);
    this.forcesRow.hidden = !info?.forces;
    this.forcesEl.textContent = info?.forces ?? '';
    if (!info) {
      this.coordEl.textContent = '(—, —)';
      this.terrainEl.textContent = 'Uncharted';
      this.yieldsEl.textContent = '—';
      delete this.yieldsEl.dataset.values;
      this.featureRowEl.classList.add('hidden');
      return;
    }
    this.coordEl.textContent = `(${info.x}, ${info.y})`;
    this.terrainEl.textContent = info.terrainName;
    const signature = [info.food, info.prod, info.trade].join('/');
    if (this.yieldsEl.dataset.values !== signature) {
      this.yieldsEl.replaceChildren(
        yieldMedal('food', 'Food', info.food),
        yieldMedal('production', 'Production', info.prod),
        yieldMedal('trade', 'Trade', info.trade),
      );
      this.yieldsEl.dataset.values = signature;
    }
    if (info.featureText) {
      this.featureEl.textContent = info.featureText;
      this.featureRowEl.classList.remove('hidden');
    } else {
      this.featureRowEl.classList.add('hidden');
    }
  }

  updateCombat(readout: CombatReadout | null, inspecting = false): void {
    this.combatPanel.toggleAttribute('data-inspecting', inspecting);
    this.combatPanel.classList.toggle('hidden', !readout);
    if (!readout) return;
    const {odds, context} = readout;
    const chance = odds.shot?.hitProbability ?? odds.winProbability;
    document.getElementById('combat-chance-label')!.textContent = odds.shot ? 'Chance to hit' : 'Chance to win';
    const shotLine = document.getElementById('combat-shot')!;
    shotLine.hidden = !odds.shot;
    if (odds.shot) shotLine.textContent = 'On hit: −' + odds.shot.damage + ' HP' +
      (odds.shot.damage === odds.defenderHp ? (odds.siteOwnerId ? ' · Opens site to capture' : ' · Lethal') : '') + ' · No retaliation';
    this.fireButton.hidden = !odds.shot || !readout.inRange;
    this.fireButton.textContent = readout.surpriseWarOn ? 'Review surprise attack' : 'Fire shot';
    this.fireButton.onclick = this.fireButton.hidden ? null : () => {
      if (this.selectedUnitId === odds.attackerId)
        this.actions.dispatch({type:'ATTACK_TILE', attackerId:odds.attackerId, target:readout.target,
          ...(readout.surpriseWarOn && {surpriseWarOn:readout.surpriseWarOn})});
    };
    this.combatWinEl.textContent = chance > 0 && chance < 1 ? '<1%' : chance > 99 && chance < 100 ? '>99%' : `${Math.round(chance)}%`;
    this.combatContext.textContent = context;
    this.combatContext.hidden = !context;
    this.combatAtkName.textContent = odds.attackerName;
    this.combatAtkStr.textContent = odds.terrain ? String(odds.attackerEffective) : '—';
    this.combatDefName.textContent = odds.defenderName + (odds.siteOwnerId ? ' · ' + odds.defenderHp + ' HP' : '');
    this.combatDefStr.textContent = odds.terrain ? String(odds.defenderEffective) : '—';
    const ground = odds.terrain;
    this.combatGroundArt.hidden = !ground;
    if (ground) this.combatGroundArt.src = '/assets/terrain_connected/portraits/' + ground.id + '.png';
    const {name, effect} = combatGround(ground);
    this.combatGroundName.textContent = name;
    this.combatGroundEffect.textContent = effect;
  }

  updateMoveMode(mode: MoveMode, hasTargets = false): void {
    this.attackBtn.setAttribute('aria-pressed', String(mode === 'attack'));
    this.moveBtn.dataset.tip = mode === 'group' ? 'Stop choosing a destination for these units.' :
      mode === 'unit' ? 'Choose a highlighted tile to move this turn, or a farther tile for a multi-turn march.' :
      'Show where this unit can move this turn. Choose a farther tile and it will keep moving toward it on later turns.';
    this.moveBtn.setAttribute('aria-pressed', String(mode === 'unit' || mode === 'group'));
    this.moveBtn.replaceChildren(mode === 'group' ? medal('actions', 'move_stack') : medal('tactical', 'path_dest_move'),
      mode === 'group' ? 'Cancel group move' : mode === 'unit' ? 'Choose destination…' : 'Move');
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (unit) this.unitPositionEl.textContent = mode === 'group'
      ? `Choose a destination for ${getMoveGroup(this.state, unit).length} units`
      : mode === 'attack' ? (hasTargets ? 'Choose a red enemy target' : 'No visible enemies in range') :
        `Tile (${unit.pos.x}, ${unit.pos.y})`;
  }

  updateZoom(zoom: number, strategic: boolean): void {
    this.zoomEl.textContent = `${strategic ? 'Strategic · ' : ''}${zoom.toFixed(2)}x`;
  }

  setBusy(busy: boolean) {
    if (busy) this.mapOrders.close(false);
    this.busy = busy;
    this.renderTurnAction();
    for (const button of document.querySelectorAll<HTMLButtonElement>('#endgame button'))
      button.disabled = busy;
  }

  showToast(msg: string, duration = 4500): void {
    if (document.querySelector<HTMLDialogElement>('#endgame')!.open) {
      document.getElementById('endgame-status')!.textContent = msg;
      return;
    }
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), duration);
  }

  private showEventToast(events: SimEvent[], before: GameState): void {
    for (const ev of events) {
      if (ev.type === 'LOYALTY_CHANGED' && ev.loss > 0)
        this.showToast(this.state.cities[ev.cityId]!.name + ' · Loyalty falling');
      else if (ev.type === 'RESEARCH_INSIGHT' && ev.civId === this.human.id)
        this.showToast(TECHS_BY_ID[ev.techId]!.name + ' insight · ' + ev.amount + ' science saved');
      else if (ev.type === 'RANGED_ATTACK_RESOLVED') {
        const sides = playerCombatants(before, ev, this.human.id);
        if (sides) {
          const atkName = (sides.attacking ? 'Your ' : 'Enemy ') + sides.attacker;
          const defName = (sides.attacking ? 'enemy ' : 'your ') + sides.defender;
          const outcome = ev.damage
            ? `${atkName} hit ${defName} for −${ev.damage} HP${ev.defenderHpAfter ? ` (${ev.defenderHpAfter} left)` : ev.siteOwnerId ? ' · Ready for occupation' : ' · Defeated'}`
            : `${atkName} missed ${defName}`;
          this.showToast(outcome + ' · ' + combatGround(ev.terrain).summary, 5500);
        }
      } else if (ev.type === 'COMBAT_RESOLVED' && !ev.capturedCityId) {
        const sides = playerCombatants(before, ev, this.human.id);
        if (!sides) continue;
        const {attacking, attacker: atkName, defender: defName} = sides;
        const survivor = ev.attackerWon
          ? this.state.units[ev.attackerId]
          : ev.defenderId
            ? this.state.units[ev.defenderId]
            : undefined;
        const hp = survivor ? ` (${survivor.hp}/${survivor.maxHp} HP)` : '';
        const result = ev.withdrew
          ? `${atkName} withdrew from ${defName}${hp}`
          : attacking
            ? ev.attackerWon
              ? `${atkName} defeated ${defName}${hp}`
              : `${atkName} was defeated by ${defName}${hp}`
            : ev.attackerWon
              ? `${defName} was defeated by ${atkName}${hp}`
              : `${defName} repelled ${atkName}${hp}`;
        const subject = ev.withdrew && !attacking ? 'Enemy ' : 'Your ';
        this.showToast(subject + result + ' · ' + combatGround(ev.terrain).summary, 5500);
      } else if (ev.type === 'UNIT_PURCHASED' && this.state.units[ev.unitId]?.ownerCivId === this.human.id) {
        const name = UNITS_BY_ID[this.state.units[ev.unitId]!.typeId]!.name;
        this.cities.showPurchase(ev.cityId, name + ' purchased for ' + ev.costGold + ' gold.');
      } else if (ev.type === 'UNIT_UPGRADED' && this.state.units[ev.unitId]?.ownerCivId === this.human.id) {
        this.showToast(UNITS_BY_ID[ev.fromTypeId]!.name + ' upgraded to ' + UNITS_BY_ID[ev.toTypeId]!.name);
      } else if (ev.type === 'UNIT_REST_CHANGED') {
        const unit = this.state.units[ev.unitId];
        if (unit?.ownerCivId === this.human.id) {
          const name = UNITS_BY_ID[unit.typeId]!.name;
          if (ev.resting) this.showToast(`${name} resting until healed`);
          else if (unit.hp === unit.maxHp) this.showToast(`${name} fully healed`);
        }
      } else if (ev.type === 'AUTO_EXPLORE_CHANGED' && this.state.units[ev.unitId]?.ownerCivId === this.human.id) {
        const notes = {
          started: 'Scout is auto-exploring',
          cancelled: 'Scout is back under your control',
          danger: 'Scout stopped exploring · Enemy nearby',
          complete: 'Scout stopped exploring · No safe route to uncharted ground',
        };
        this.showToast(notes[ev.status]);
      } else if (ev.type === 'MOVE_ORDER_CHANGED' && !events.some(e => e.type === 'RALLY_ORDERED')) {
        const unit = this.state.units[ev.unitId];
        if (unit?.ownerCivId === this.human.id) {
          const notes = {queued:'Route queued', cancelled:'Route cancelled', blocked:'Route blocked', arrived:'Arrived'};
          this.showToast(UNITS_BY_ID[unit.typeId]!.name + ' · ' + notes[ev.status]);
        }
      } else if (ev.type === 'COMMAND_REJECTED') {
        this.showToast(ev.reason);
      }
    }
  }

  cycleUnit() {
    if (this.endTurnBtn.hasAttribute('disabled')) return false;
    const unit = nextReadyUnit(this.state, this.selectedUnitId);
    if (!unit) return false;
    this.actions.onSelectUnit(unit.id, unit.pos);
    return true;
  }

  finishTurn() {
    if (!this.endTurnBtn.hasAttribute('disabled')) this.actions.onEndTurn();
  }

  private bindEvents(): void {
    document.getElementById('btn-review-orders')!.onclick = () => this.promptDecisions(true);
    document.getElementById('btn-save')!.addEventListener('click', () => this.actions.onSave());
    document.getElementById('endgame-load')!.onclick = () => this.actions.onLoad();
    document.getElementById('btn-load')!.addEventListener('click', () => this.actions.onLoad());

    this.techBtn.addEventListener('click', () => this.mapOrders.openResearch(this.techBtn));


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
    this.attackBtn.onclick = () => this.actions.onToggleAttack();
    this.autoExploreBtn.onclick = () => {
      const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
      if (unit) this.actions.dispatch({ type: 'SET_AUTO_EXPLORE', unitId: unit.id, enabled: !unit.autoExplore });
    };
    this.cancelRoute.onclick = () => {
      if (this.selectedUnitId) this.actions.dispatch({type:'CANCEL_MOVE', unitId:this.selectedUnitId});
    };
    this.skipBtn.onclick = () => {
      if (this.selectedUnitId) this.actions.dispatch({type:'SKIP_UNIT_TURN', unitId:this.selectedUnitId});
    };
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


  }

  private render(): void {
    this.diplomacy.render();
    const human = this.human;
    const pendingOffers = this.diplomacy.actionableOffers.length;
    this.inboxBtn.hidden = pendingOffers === 0;
    const noun = pendingOffers === 1 ? 'proposal' : 'proposals';
    this.inboxBtn.querySelector('strong')!.textContent = String(pendingOffers);
    this.inboxBtn.querySelector('span')!.textContent = 'diplomatic ' + noun;
    this.inboxBtn.setAttribute('aria-label', `Diplomacy inbox, ${pendingOffers} incoming ${noun}`);
    const dipBtn = document.getElementById('btn-diplomacy');
    if (dipBtn) {
      dipBtn.dataset.pending = pendingOffers > 0 ? String(pendingOffers) : '';
      dipBtn.setAttribute(
        'aria-label',
        pendingOffers > 0 ? `Diplomacy (${pendingOffers} incoming ${noun})` : 'Diplomacy',
      );
    }
    this.turnEl.textContent = String(this.state.turn);
    this.yearEl.textContent = campaignDate(this.state);
    this.victory.render();
    const income = computeEmpireIncome(this.state, human);
    this.goldEl.textContent = `${human.gold} (${income.gold >= 0 ? '+' : '−'}${Math.abs(income.gold)}/turn)`;
    this.scienceEl.textContent = `+${income.science}/turn`;

    const techCost = human.activeTechId && TECHS_BY_ID[human.activeTechId]
      ? researchCost(human, TECHS_BY_ID[human.activeTechId]!, this.state) : 0;
    const techSig = `${human.activeTechId ?? ''}:${human.techProgress}:${techCost}:${income.science}`;
    if (this.techBtn.dataset.sig !== techSig) {
      this.techBtn.dataset.sig = techSig;
      this.techBtn.nextElementSibling?.remove();
      this.techBtn.dataset.tip = 'Choose what to research next. Your cities earn science toward it each turn.';
      if (human.activeTechId) {
        const tech = TECHS_BY_ID[human.activeTechId];
        this.techBtn.replaceChildren(
          medal('techs', human.activeTechId),
          `${tech?.name ?? human.activeTechId} · ${human.techProgress}/${tech ? techCost : '?'}`,
        );
        if (tech) {
          const remaining = Math.max(0, techCost - human.techProgress);
          const turns = Math.max(1, Math.ceil(remaining / income.science));
          this.techBtn.dataset.tip = tech.name + ' needs ' + remaining + ' more science. ' + (income.science > 0
            ? 'About ' + turns + (turns === 1 ? ' turn' : ' turns') + ' at your current rate.'
            : 'Your cities currently produce no science per turn.');
          this.techBtn.after(codexBook('techs/' + tech.id));
        }
      } else {
        this.techBtn.replaceChildren(medal('codex', 'cat_techs'), 'Research');
      }
    }

    this.techTree.render(this.state);
    this.renderTurnAction();
    this.renderUnitBar();
    this.cities.render();
    this.cityOverview.render();
  }

  private renderTurnAction() {
    const active = !this.busy && !this.state.winner && this.state.civs[this.state.activeCivIndex]?.isHuman;
    const choices = active ? this.pendingChoices(true) : [];
    const ready = active ? Object.values(this.state.units).filter(u => u.ownerCivId === this.human.id && awaitsOrders(u)) : [];
    const count = choices.length + ready.length;
    const remaining = count + (count === 1 ? ' action remaining' : ' actions remaining');
    const review = document.querySelector<HTMLButtonElement>('#btn-review-orders')!;
    review.disabled = !active;
    review.setAttribute('aria-label', 'Review orders, ' + remaining);
    const badge = document.getElementById('turn-order-count')!;
    badge.hidden = !count;
    badge.textContent = String(count);

    let label = active ? 'End Turn' : this.state.winner ? 'Game over' : 'Please wait';
    let subject = '';
    let picture = art('actions', 'end_turn');
    let visit = () => this.finishTurn();
    const choice = choices[0];
    if (choice) {
      label = choice.icon === 'food' ? 'Improve a tile' : choice.label;
      subject = choice.icon === 'science' ? '' : choice.detail;
      picture = art('icons', choice.icon);
      visit = choice.visit;
    } else if (ready.length) {
      const settler = foundingSettler(this.state);
      const founding = settler && awaitsOrders(settler) ? settler : undefined;
      const unit = founding ?? nextReadyUnit(this.state, this.selectedUnitId)!;
      label = founding ? 'Settle capital' : 'Give orders';
      subject = UNITS_BY_ID[unit.typeId]!.name + (unit.isArmy ? ' Army' : '');
      picture = founding ? art('actions', 'found_city') : unitPortrait(unit.typeId, unit.isArmy);
      visit = () => {
        this.actions.onSelectUnit(unit.id, unit.pos);
        const order = founding && !this.foundCityBtn.disabled && !this.foundCityBtn.classList.contains('hidden')
          ? this.foundCityBtn : this.moveBtn;
        order.focus({preventScroll: true});
      };
    }
    const button = this.endTurnBtn;
    button.disabled = !active;
    button.onclick = active ? visit : null;
    const icon = button.querySelector('img')!;
    if (icon.getAttribute('src') !== picture) icon.src = picture;
    button.querySelector('strong')!.textContent = label;
    button.querySelector('small')!.textContent = subject;
    button.setAttribute('aria-label', [label, subject, count ? remaining : ''].filter(Boolean).join(', '));
    button.dataset.tip = [choice?.label, choice?.detail, choice ? '' : subject || label, count ? remaining : ''].filter(Boolean).join(' · ');
    button.classList.toggle('hud-btn-ready', Boolean(active && !count));
  }

  private renderUnitBar(): void {
    const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
    if (!unit) {
      this.unitBar.classList.add('hidden');
      return;
    }
    this.unitBar.classList.remove('hidden');
    const def = UNITS_BY_ID[unit.typeId];
    const afloat = isCoastEmbarked(this.state, unit);
    const status = unitStatus(unit);
    this.unitStatusEl.textContent = status === 'Ready' ? 'Ready for orders' : status;
    if (afloat) this.unitStatusEl.textContent = 'Coastal passage · ' + status;
    const upgrade = unitUpgrade(this.state, unit);
    document.getElementById('unit-upgrade')!.hidden = !upgrade;
    if (upgrade) {
      this.upgradeBtn.querySelector('img')!.src = unitPortrait(upgrade.target.id, unit.isArmy);
      this.upgradeBtn.querySelector('span')!.textContent = 'Upgrade to ' + upgrade.target.name + ' · ' + upgrade.costGold + ' gold';
      this.upgradeBtn.disabled = !!upgrade.reason;
      document.getElementById('upgrade-note')!.textContent = upgrade.reason || describeRefit(def!,upgrade.target,unit.isArmy) + '. Uses remaining movement.';
      this.upgradeBtn.onclick = () => this.actions.dispatch({ type: 'UPGRADE_UNIT', unitId: unit.id, targetTypeId: upgrade.target.id });
    }
    this.cancelRoute.hidden = !unit.march;
    if (unit.march) {
      const target = unit.march.path[unit.march.path.length - 1]!;
      this.unitStatusEl.textContent = (afloat ? 'Sailing' : 'Marching') + ` to (${target.x}, ${target.y})`;
    }
    this.unitPositionEl.textContent = `Tile (${unit.pos.x}, ${unit.pos.y})`;
    const unitLabelSig = `${unit.typeId}:${unit.isArmy ? 1 : 0}`;
    if (this.unitNameEl.dataset.sig !== unitLabelSig) {
      this.unitNameEl.dataset.sig = unitLabelSig;
      this.unitThumb.src = unitPortrait(unit.typeId, unit.isArmy);
      this.unitThumb.alt = '';
      this.unitNameEl.replaceChildren(codexLink('units/' + unit.typeId, (def?.name ?? unit.typeId) + (unit.isArmy ? ' Army' : '')));
    }
    this.unitStatsEl.textContent = `HP ${unit.hp}/${unit.maxHp} • Moves ${Number(unit.movesLeft.toFixed(2))} • Attack ${def?.attack ?? 0} / Defense ${def?.defense ?? 0}`;

    const stack = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === unit.ownerCivId && u.pos.x === unit.pos.x && u.pos.y === unit.pos.y,
    );
    const capacity = def?.cargoCapacity ?? 0;
    const note = document.getElementById('unit-field-note')!;
    const site = def?.canFoundCity && !afloat && !unit.transportId && !unit.resting && !unit.skippedMoves
      ? settlementSurvey(this.state, unit) : undefined;
    this.foundCityBtn.disabled = !!site?.blocked;
    let instruction = site?.description ?? '';
    if (def?.domain === 'naval') {
      const research = oceanResearch(this.human);
      instruction = research ? 'Sail along the coast. ' + research + '.' :
        capacity ? (unit.cargoUnitIds.length ? 'Cross open ocean with your passengers. Open Cargo to select a unit for landing.' :
          'This ship can cross open ocean. Select a nearby land unit and choose Board to take it along.') : '';
    } else if (afloat) instruction = 'This unit can sail along the coast. Board a transport to cross open ocean.';
    note.hidden = !instruction;
    if (note.textContent !== instruction) note.textContent = instruction;
    this.stackTrigger.hidden = !capacity && stack.length < 2;
    this.stackTrigger.textContent = capacity ? `Cargo · ${unit.cargoUnitIds.length}/${capacity}` : `${stack.length} units here`;
    document.getElementById('stack-title')!.textContent = capacity ? def!.name + ' cargo' : 'Units on this tile';
    this.stackTabsEl.replaceChildren();
    this.moveGroupBtn.hidden = true;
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
        const actions = document.createElement('div');
        actions.className = 'codex-action-row';
        actions.append(row, codexBook('units/' + u.typeId));
        this.stackTabsEl.append(actions);
      }
      const group = getMoveGroup(this.state, unit);
      const count = group.length;
      const combatCount = group.filter((u) => isCombatUnit(u.typeId)).length;
      this.moveGroupBtn.hidden = count < 2 || combatCount > 1;
      this.moveGroupBtn.querySelector('span')!.textContent = `Move ${count} units together`;
    }
    if (capacity) {
      if (!unit.cargoUnitIds.length) this.stackTabsEl.append('No passengers aboard.');
      for (const passenger of Object.values(this.state.units)) {
        if (!canEmbark(this.state, passenger, unit)) continue;
        const load = document.createElement('button');
        load.type = 'button';
        const portrait = document.createElement('img');
        portrait.src = unitPortrait(passenger.typeId, passenger.isArmy);
        portrait.alt = '';
        const location = document.createElement('small');
        location.textContent = `(${passenger.pos.x}, ${passenger.pos.y})`;
        load.append(portrait, 'Load ' + UNITS_BY_ID[passenger.typeId]!.name + (passenger.isArmy ? ' Army' : ''), location);
        load.onclick = () => {
          this.actions.dispatch({type:'EMBARK', unitId:passenger.id, shipId:unit.id});
          this.stackTrigger.focus();
        };
        this.stackTabsEl.append(load);
      }
      if (this.stackTabsEl.childElementCount === 0) this.stackTabsEl.append(' Bring a land unit with movement left alongside to board.');
    }

    const station = Object.values(this.state.cities).find(
      (c) => c.ownerCivId === this.human.id && c.pos.x === unit.pos.x && c.pos.y === unit.pos.y,
    );
    this.openCityBtn.hidden = !station;
    this.openCityBtn.textContent = station ? 'Open ' + station.name : '';
    this.openCityBtn.onclick = station ? () => this.openCityModal(station.id) : null;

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
    const unavailable = Boolean(unit.transportId || unit.resting || unit.skippedMoves);
    this.autoExploreBtn.hidden = !def?.canAutoExplore || unavailable;
    this.autoExploreBtn.setAttribute('aria-pressed', String(!!unit.autoExplore));
    const exploreHint = unit.autoExplore ? 'Stop exploring and take control of this scout.'
      : 'Chart new ground each turn. The scout stops if threatened or out of safe routes.';
    this.autoExploreBtn.dataset.tip = exploreHint;
    this.autoExploreBtn.setAttribute('aria-description', exploreHint);
    this.moveBtn.classList.toggle('hidden', unavailable);
    this.attackBtn.hidden = unavailable || afloat || !def?.attack;
    this.attackBtn.disabled = unit.movesLeft <= 0;
    this.attackBtn.querySelector('span')!.textContent = def?.rangedShot ? 'Shoot · ' + def.rangedShot.range + ' tiles' : 'Attack';
    this.attackBtn.dataset.tip = def?.rangedShot ? 'Choose a visible enemy within ' + def.rangedShot.range +
      ' tiles. Fire from this tile without taking return damage.' : 'Choose a red enemy target to attack this turn.';
    this.fortifyBtn.classList.toggle('hidden', unavailable || afloat);
    this.skipBtn.hidden = !awaitsOrders(unit);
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
    const matchingCount = armyCandidates(this.state, unit.ownerCivId, unit.pos, unit.typeId).length;
    this.formArmyBtn.classList.toggle('hidden', unavailable || matchingCount < 3 || (def?.attack ?? 0) <= 0);
    this.formArmyBtn.dataset.tip = 'Merge 3 matching units on this tile or adjacent into an Army (' + BALANCE.combat.armyMultiplier + '× strength).';
    this.foundCityBtn.classList.toggle(
      'hidden',
      !def?.canFoundCity || unavailable || afloat,
    );
  }
}
