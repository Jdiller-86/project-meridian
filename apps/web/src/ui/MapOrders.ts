import { BUILDINGS_BY_ID, CIVS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  computeCityYields, computeEmpireIncome, getAvailableBuilds, getAvailableTechs, getProductionItemCost,
  isProductionAvailable, productionRecommendations, researchCost, researchRecommendations, workshopTurns,
  type AdvisorOffice, type City, type Civilization, type GameCommand, type GameState, type GridCoord,
  type ProductionOrder, type ResourceId, type SimEvent,
} from '@meridian/sim-core';
import { orderName, productionForecast, turnsToFinish } from './cityPlanning.js';
import { projectArt } from './cityPrograms.js';
import { advisorSeal } from './advisorSeal.js';
import { art, entries, techKey, unlocks } from './codexEntries.js';
import { supplyPartner } from './productionSupply.js';
import { unitPortrait } from './unitArt.js';
import { victoryAdvice } from './victoryAdvice.js';
import { paths } from './victoryPaths.js';
import './mapOrders.css';

interface MapOrderActions {
  openWorkshop: (cityId: string) => void;
  openTree: () => void;
  locate: (pos: GridCoord) => () => void;
  negotiate: (civId: string, resource: ResourceId) => void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function button(key: string, label: string, run: () => void) {
  const b = element('button', label);
  b.type = 'button';
  b.dataset.mapOrder = key;
  b.onclick = run;
  return b;
}

function estimate(turns: number | null, stalled: string) {
  return turns === null || !Number.isFinite(turns) ? stalled :
    'About ' + turns + (turns === 1 ? ' turn' : ' turns');
}

function orderSection(id: 'current' | 'choices', title: string) {
  const section = element('section');
  section.id = 'map-order-' + id;
  const heading = element('h3', title);
  heading.id = section.id + '-title';
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading);
  return section;
}

function currentProject(name: string, image: string, timing: string, value: number, cost: number,
  units: string, progressLabel: string) {
  const project = element('div');
  project.className = 'map-current-project';
  const icon = element('img');
  icon.src = image;
  icon.alt = '';
  const meter = element('progress');
  meter.max = cost;
  meter.value = value;
  meter.setAttribute('aria-label', name + ' ' + progressLabel + ' progress');
  const title = element('h4', name);
  title.id = 'map-order-project-name';
  project.append(icon, title, element('small', timing), meter,
    element('span', Math.floor(value) + ' / ' + cost + ' ' + units));
  return project;
}

/** The advisor who speaks for each victory path when a choice advances it. */
const pathOffice: Record<keyof typeof paths, AdvisorOffice> = {economic:'trade', tech:'science', cultural:'attitude', domination:'military'};

/** The advisor pick that explains how a choice advances the victory the court is pursuing. */
const victoryPick = (route: {path: keyof typeof paths; nextStep: string}) =>
  ({office: pathOffice[route.path], reason: 'Advances your ' + paths[route.path].name + ' victory. ' + route.nextStep});

/** Put the victory note first; an advisor who already recommends the choice speaks once, with both reasons. */
function withVictory(picks: {office: AdvisorOffice; reason: string}[], pick: {office: AdvisorOffice; reason: string}) {
  const same = picks.findIndex(p => p.office === pick.office);
  if (same >= 0) pick.reason += ' ' + picks.splice(same, 1)[0]!.reason;
  picks.unshift(pick);
}

function choice(id: string, name: string, image: string, purpose: string, timing: string, verb: string, run: () => void, extra?: string) {
  const b = button('pick-' + id, '', run);
  b.className = 'map-order-choice';
  const portrait = element('img');
  portrait.src = image;
  portrait.alt = '';
  const title = element('strong', name);
  const detail = element('span', purpose);
  const time = element('small', timing);
  b.append(portrait, title, time, detail);
  if (extra) {
    const note = element('small', extra);
    note.className = 'map-order-unlocks';
    b.append(note);
  }
  b.setAttribute('aria-label', verb + ' ' + name + '. ' + timing + '. ' + purpose + (extra ? ' ' + extra + '.' : ''));
  return b;
}

export class MapOrders {
  private readonly panel = element('section');
  private readonly advicePanel = document.getElementById('map-order-advice')!;
  private readonly title = element('h2');
  private readonly body = element('div');
  private readonly status = element('p');
  private readonly more: HTMLButtonElement;
  private view?: {kind:'city'; cityId:string; civId:string} | {kind:'research'; civId:string; afterStart?: () => void};
  private opener?: HTMLElement;
  private rendered?: GameState;
  private restoreMap?: () => void;

  constructor(private readonly getState: () => GameState,
    private readonly dispatch: (cmd: GameCommand) => SimEvent[] | undefined,
    private readonly actions: MapOrderActions) {
    this.panel.id = 'map-orders';
    this.panel.hidden = true;
    this.title.id = 'map-orders-title';
    this.title.tabIndex = -1;
    this.panel.setAttribute('aria-labelledby', this.title.id);
    this.body.className = 'map-orders-body';
    this.status.id = 'map-orders-status';
    this.status.setAttribute('role', 'status');
    const header = element('header');
    header.append(this.title, button('close', 'Close', () => this.close()));
    this.more = button('catalogue', '', () => {
      if (this.view?.kind === 'city') this.actions.openWorkshop(this.view.cityId);
      else if (this.view) this.actions.openTree();
    });
    this.panel.append(header, this.status, this.body, this.more);
    this.panel.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !this.advicePanel.matches(':popover-open')) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    document.getElementById('hud')!.append(this.panel);
  }

  get isOpen() { return !this.panel.hidden; }

  openCity(cityId: string, opener?: HTMLElement) {
    const state = this.getState(), civ = state.civs.find(c => c.isHuman);
    if (civ && state.cities[cityId]?.ownerCivId === civ.id)
      this.open({kind:'city', cityId, civId:civ.id}, opener);
  }

  openResearch(opener?: HTMLElement, {focusTech, afterStart}: {focusTech?: string; afterStart?: () => void} = {}) {
    const civ = this.getState().civs.find(c => c.isHuman);
    if (!civ) return;
    this.open({kind:'research', civId:civ.id, afterStart}, opener);
    if (focusTech) {
      const target = focusTech === civ.activeTechId ? '.current-discovery h3' : '[data-map-order="pick-' + CSS.escape(focusTech) + '"]';
      this.body.querySelector<HTMLElement>(target)?.focus();
    }
  }

  private open(view: NonNullable<MapOrders['view']>, opener?: HTMLElement) {
    this.close(false);
    const focused = document.activeElement;
    this.opener = opener ?? (focused instanceof HTMLElement ? focused : undefined);
    this.view = view;
    this.panel.hidden = false;
    this.refresh();
    this.body.scrollTop = 0;
    if (this.isOpen) this.title.focus({preventScroll:true});
  }

  close(restoreFocus = true) {
    if (!this.view) return;
    this.view = undefined;
    this.rendered = undefined;
    this.advicePanel.hidePopover();
    this.panel.hidden = true;
    this.status.textContent = '';
    this.returnToMap();
    if (restoreFocus) {
      const target = this.opener?.isConnected && this.opener !== document.body && this.opener.getClientRects().length
        ? this.opener : document.querySelector<HTMLElement>('#app canvas');
      target?.focus({preventScroll:true});
    }
    this.opener = undefined;
  }

  private returnToMap() {
    const restore = this.restoreMap;
    this.restoreMap = undefined;
    restore?.();
  }

  refresh() {
    const view = this.view;
    if (!view) return;
    const state = this.getState();
    if (this.rendered === state) return;
    const civ = state.civs.find(c => c.isHuman);
    if (state.winner || civ?.id !== view.civId || (view.kind === 'city' && state.cities[view.cityId]?.ownerCivId !== civ.id)) {
      this.close(false);
      return;
    }
    if (this.rendered?.turn !== state.turn) this.status.textContent = '';
    this.rendered = state;
    const last = document.activeElement instanceof HTMLElement && this.body.contains(document.activeElement)
      ? document.activeElement.dataset.mapOrder : undefined;
    this.advicePanel.hidePopover();
    this.body.replaceChildren();
    if (view.kind === 'city') {
      const city = state.cities[view.cityId]!;
      this.title.textContent = city.name + ' orders';
      this.more.textContent = 'Full production catalogue';
      this.more.dataset.mapOrder = 'catalogue';
      if (this.restoreMap) {
        this.body.append(button('back', 'Back to ' + city.name, () => {
          this.returnToMap();
          this.rendered = undefined;
          this.refresh();
          this.title.focus({preventScroll:true});
        }));
      } else this.cityOrders(state, civ, city);
    } else {
      this.title.textContent = 'Research';
      this.more.textContent = 'View full tech tree';
      this.more.dataset.mapOrder = 'tree';
      this.researchOrders(state, civ);
    }
    this.more.hidden = !!this.restoreMap;
    if (last) (this.body.querySelector<HTMLElement>('[data-map-order="' + CSS.escape(last) + '"]') ?? this.title)
      .focus({preventScroll:true});
  }

  private issue(cmd: GameCommand, success: string, afterSuccess?: () => void) {
    const events = this.dispatch(cmd);
    if (!this.view) return;
    this.refresh();
    const rejected = events?.find(e => e.type === 'COMMAND_REJECTED');
    if (events?.length && !rejected) afterSuccess?.();
    this.status.textContent = rejected ? rejected.reason : events?.length ? success : 'The order could not be issued.';
  }

  private withAdvice(content: HTMLElement, name: string, entryKey: string, picks: {office: AdvisorOffice; reason: string}[]) {
    if (!picks.length) return content;
    const row = element('div');
    row.className = 'map-order-row';
    const seal = advisorSeal(name, picks, this.advicePanel, entryKey);
    seal.dataset.mapOrder = 'advice-' + entryKey;
    seal.append('Recommended');
    row.append(content, seal);
    return row;
  }

  private cityOrders(state: GameState, civ: Civilization, city: City) {
    const builds = getAvailableBuilds(state, city);
    const forecast = productionForecast(state, city, civ, computeCityYields(state, city).prod, builds);
    const head = city.productionQueue[0];
    const replace = !!head && (forecast.needsOrder || head.id === 'world_bank') && !isProductionAvailable(builds, head);
    const enqueue = !!head && !replace;
    const current = orderSection('current', 'Current production');
    this.body.append(current);
    if (head) {
      const fixed = head.id === 'world_bank';
      const progress = fixed ? city.bankTurns ?? 0 : city.productionProgress;
      current.append(currentProject(orderName(head), head.kind === 'unit' ? unitPortrait(head.id) : projectArt(head.id),
        forecast.detail || estimate(forecast.turns, 'Waiting for production'), progress,
        getProductionItemCost(head.kind, head.id, civ), fixed ? 'turns' : 'production', 'production'));
      const next = city.productionQueue[1];
      if (next) {
        const rest = city.productionQueue.length - 2;
        current.append(element('p', 'Up next · ' + orderName(next) + (rest ? ' · ' + rest + ' more in queue' : '')));
      }
    } else current.append(element('p', 'Workshop idle'));
    if (forecast.missing?.length) {
      const remedies = element('div');
      remedies.className = 'map-order-remedies';
      for (const {resource, name, location} of forecast.missing) {
        if (location) remedies.append(button('locate-' + resource, 'Show ' + name + ' deposit', () => {
          this.restoreMap = this.actions.locate(location);
          this.rendered = undefined;
          this.refresh();
          this.body.querySelector('button')?.focus({preventScroll:true});
        }));
        const partner = supplyPartner(state, civ.id, resource);
        if (partner) remedies.append(button('negotiate-' + resource, 'Ask ' + CIVS_BY_ID[partner.templateId]!.name + ' for ' + name,
          () => this.actions.negotiate(partner.id, resource)));
      }
      if (remedies.childElementCount) current.append(remedies);
      else current.append(element('p', 'Connect a deposit or arrange an import to resume this order.'));
    }

    const recs = productionRecommendations(state, city, builds);
    const office = (id: string) => recs.find(p => p.office === id)?.itemId;
    const advice = victoryAdvice(state);
    const route = [advice?.primary, advice?.alternative].find(r => r?.action?.kind === 'production' && r.action.cityId === city.id);
    const strategic = route?.action?.kind === 'production' ? route.action.itemId : undefined;
    const legal = new Set([...builds.buildings, ...builds.units].map(item => item.id));
    const candidates = [office('military'), office('attitude') ?? builds.units.find(u => u.canFoundCity)?.id,
      strategic, office('science'), office('trade'), office('foreign'), ...legal];
    const queued = new Set(city.productionQueue.map(p => p.id));
    const ids = [...new Set(candidates)].filter((id): id is string => !!id && legal.has(id) && !queued.has(id))
      .filter((id, index) => index < 3 || recs.some(pick => pick.itemId === id));
    if (!ids.length && enqueue && builds.units[0]) ids.push(builds.units[0].id);
    const choices = orderSection('choices', replace ? 'Replace ' + orderName(head!) : enqueue ? 'Add to queue' : 'Choose production');
    this.body.append(choices);
    if (!ids.length) choices.append(element('p', 'No projects are available.'));
    if (replace && head?.id === 'world_bank') choices.append(element('p', 'Replacing the World Bank resets its construction time.'));
    for (const id of ids) {
      const unit = UNITS_BY_ID[id], building = BUILDINGS_BY_ID[id];
      const order: ProductionOrder = {id, kind: unit ? 'unit' : building!.kind === 'module' ? 'wonder' : building!.kind};
      const name = orderName(order);
      const turns = workshopTurns(state, city, civ, enqueue ? [...city.productionQueue, order] : [order], builds);
      const why = unit?.role ?? building!.description;
      const project = choice(id, name, unit ? unitPortrait(id) : projectArt(id), why,
        estimate(turns, enqueue ? 'Queue is waiting' : 'Waiting for production'), enqueue ? 'Queue' : 'Start', () =>
          this.issue({type: enqueue ? 'QUEUE_PRODUCTION' : 'SET_PRODUCTION', cityId:city.id, ...order},
            (enqueue ? 'Queued ' : 'Started ') + name + ' in ' + city.name + '.'));
      const picks: {office: AdvisorOffice; reason: string}[] = recs.filter(pick => pick.itemId === id);
      if (id === strategic && route) withVictory(picks, victoryPick(route));
      choices.append(this.withAdvice(project, name, (unit ? 'units/' : 'buildings/') + id, picks));
    }
  }

  private researchOrders(state: GameState, civ: Civilization) {
    const techs = getAvailableTechs(state, civ.id);
    const recs = researchRecommendations(state, civ.id);
    const {science} = computeEmpireIncome(state, civ);
    const time = (id: string) => estimate(turnsToFinish(researchCost(civ, TECHS_BY_ID[id]!, state), civ.techProgress, science),
      'Waiting for science');
    const current = orderSection('current', 'Current research');
    this.body.append(current);
    if (civ.activeTechId) {
      const tech = TECHS_BY_ID[civ.activeTechId]!;
      current.className = 'current-discovery';
      const heading = current.querySelector('h3')!;
      heading.tabIndex = -1;
      heading.dataset.mapOrder = 'current';
      heading.setAttribute('aria-describedby', 'map-order-project-name');
      const project = currentProject(tech.name, art('techs', tech.id), time(tech.id), civ.techProgress, researchCost(civ, tech, state),
        'science · +' + science + ' per turn', 'research');
      current.append(this.withAdvice(project, tech.name, techKey(tech.id), recs.filter(pick => pick.techId === tech.id)));
    } else current.append(element('p', 'No discovery selected'));
    const advice = victoryAdvice(state);
    const route = [advice?.primary, advice?.alternative].find(r => r?.action?.kind === 'research' && r.action.techId !== civ.activeTechId);
    const strategic = route?.action?.kind === 'research' ? route.action.techId : undefined;
    const office = (id: string) => recs.find(p => p.office === id)?.techId;
    const available = new Set(techs.map(t => t.id));
    const ids = [...new Set([strategic, office('military'), office('attitude') ?? office('trade'), office('science'),
      ...recs.map(r => r.techId), ...available])].filter((id): id is string => !!id && available.has(id) && id !== civ.activeTechId);
    const choices = orderSection('choices', civ.activeTechId ? 'Switch research' : 'Choose a discovery');
    this.body.append(choices);
    if (!ids.length) choices.append(element('p', civ.activeTechId ? 'No other discoveries are available.' : 'No discoveries are available.'));
    else if (civ.activeTechId && civ.techProgress > 0) choices.append(element('p', 'Switching keeps your accumulated science.'));
    const afterStart = !civ.activeTechId && this.view?.kind === 'research' ? this.view.afterStart : undefined;
    for (const id of ids) {
      const tech = TECHS_BY_ID[id]!;
      const opens = (unlocks.get(id) ?? []).map(key => entries.get(key)?.name).filter(Boolean);
      const discovery = choice(id, tech.name, art('techs', id), tech.purpose, time(id), 'Research', () =>
        this.issue({type:'SELECT_TECH', civId:civ.id, techId:id}, 'Started researching ' + tech.name + '.', afterStart),
        opens.length ? 'Unlocks ' + opens.join(', ') : undefined);
      const picks: {office: AdvisorOffice; reason: string}[] = recs.filter(pick => pick.techId === id);
      if (id === strategic && route) withVictory(picks, victoryPick(route));
      choices.append(this.withAdvice(discovery, tech.name, techKey(id), picks));
    }
  }
}
