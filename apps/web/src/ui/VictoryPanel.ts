import { victoryAdvice } from './victoryAdvice.js';
import { openScenarioAtlas } from './scenarioAtlas.js';
import { programReward } from './cityPrograms.js';
import { BUILDINGS_BY_ID, CIVS_BY_ID, TECHS_BY_ID, scenarioById } from '@meridian/content';
import {
  ECONOMIC_TARGET, economicWorth, governmentBlock, CULTURAL_TARGET, scenarioProgress,
  canContinueConquest,
  canLaunch,
  isEliminated,
  originalCapitalIds,
  relation,
  type GameState, type GridCoord,
  greatPersonThreshold,
} from '@meridian/sim-core';

import { rivalDeadlines, type RivalDeadline } from './rivalDeadlines.js';
import { rivalRace, rivalRaceText } from './rivalRace.js';
import { governmentLine, suitedGovernment } from './perks.js';
import { campaignDate } from './campaignYear.js';
import { campaignPath, paths, pathStatus, type Path } from './victoryPaths.js';
import { EndgameReport } from './endgameReport.js';
import { VictoryTracking } from './victoryTracking.js';
import './victoryScreen.css';

const pathPrograms = { tech: 'symposium', economic: 'trade_fair', cultural: 'arts_festival' } as const;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export class VictoryPanel {
  private readonly screen = document.querySelector<HTMLDialogElement>('#victory-screen')!;
  private path: Path = 'domination';
  private lastViewer = '';
  private readonly tracking: VictoryTracking;
  private opener?: HTMLElement;
  private readonly toggle = document.getElementById('btn-victory')!;
  private readonly report = new EndgameReport();
  private readonly ending = document.querySelector<HTMLDialogElement>('#endgame')!;
  private readonly launch = document.querySelector<HTMLButtonElement>('#launch-ship')!;
  constructor(
    private readonly state: () => GameState,
    launch: () => void,
    restart: () => void,
    continueConquest: () => void,
    private readonly campaignKey: () => string,
    private readonly locate: (pos: GridCoord) => void,
    private readonly reviewProduction: (cityId: string, itemId: string) => void,
    consultCouncil: () => void,
    private readonly history: () => import('./eventHistory.js').HistoryEntry[],
    private readonly adoptGovernment: (governmentId: string) => void = () => {},
  ) {
    this.tracking = new VictoryTracking(campaignKey, (path, source) => this.open(path, source));
    const nav = document.getElementById('victory-paths')!;
    for (const key of Object.keys(paths) as Path[]) {
      const button = element('button');
      button.dataset.path = key;
      button.append(element('strong', paths[key].name), element('small'), element('span', paths[key].objective));
      button.onclick = () => { this.path = key; this.render(); };
      nav.append(button);
    }
    const orders = () => openScenarioAtlas({state:this.state()});
    document.getElementById('scenario-tracker')!.onclick = orders;
    this.toggle.onclick = () => {
      if (this.state().scenarioId) { orders(); return; }
      const state = this.state(), human = state.civs.find(c => c.isHuman)!;
      const path = state.conquestOnly ? 'domination' : canLaunch(state, human) || human.arrivalTurn !== undefined ? 'tech' :
        this.lastViewer === this.campaignKey() + '/' + human.id ? this.path :
        this.tracking.firstPin() ?? this.openingPath(state, human.id);
      this.open(path, this.toggle);
    };
    document.getElementById('victory-counsel')!.onclick = () => {
      this.close();
      consultCouncil();
    };
    document.getElementById('victory-close')!.onclick = () => this.close();
    this.screen.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]'))
        (this.opener?.getClientRects().length ? this.opener : this.toggle.getClientRects().length ? this.toggle : document.getElementById('btn-actions'))?.focus();
    });
    this.launch.onclick = launch;
    document.getElementById('continue-conquest')!.onclick = continueConquest;
    document.getElementById('new-campaign')!.onclick = restart;
    this.ending.oncancel = (event) => event.preventDefault();
  }
  private openingPath(state: GameState, owner: string): Path {
    const cities = Object.values(state.cities).filter(c => c.ownerCivId === owner);
    const ownCapitalId = 'city_' + (state.civs.find(c => c.id === owner)?.templateId ?? '') + '_1';
    if (originalCapitalIds(state).some(id => id !== ownCapitalId && state.cities[id]?.ownerCivId === owner)) return 'domination';
    const venues = (path: keyof typeof pathPrograms) => cities.filter(c =>
      c.buildings.includes(BUILDINGS_BY_ID[pathPrograms[path]]!.program!.venue)).length;
    const best = (Object.keys(pathPrograms) as (keyof typeof pathPrograms)[]).sort((a,b) => venues(b) - venues(a))[0]!;
    return venues(best) ? best : 'cultural';
  }
  addRivalAlerts(container: HTMLElement) {
    const state = this.state(), viewer = state.civs.find(c => c.isHuman)!;
    const races = rivalDeadlines(state, viewer);
    if (!races.length) return;
    const group = document.createElement('section');
    group.className = 'alert-group alert-deadlines';
    group.setAttribute('aria-label', 'Rival victory deadlines');
    const head = document.createElement('div');
    head.className = 'alert-group-head';
    head.textContent = 'Rival deadlines';
    group.append(head);
    const icons: Record<RivalDeadline['path'], string> = {
      tech: '/assets/ui/icons/frames/science.png',
      economic: '/assets/ui/icons/frames/gold.png',
      cultural: '/assets/ui/icons/frames/culture.png',
    };
    for (const race of races) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rival-deadline';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', 'victory-screen');
      button.setAttribute('aria-label', race.title);
      const icon = document.createElement('img');
      icon.className = 'deadline-icon';
      icon.src = icons[race.path];
      icon.alt = '';
      const copy = document.createElement('span');
      copy.className = 'deadline-copy';
      const [who = race.title, detail = ''] = race.title.split(' · ');
      const delayMatch = detail.match(/\(([^)]+)\)/);
      const cleanDetail = detail.replace(/\s*\([^)]+\)/, '');
      const headline = document.createElement('strong');
      headline.textContent = who + (race.path === 'tech' ? ' · Spaceship' : race.path === 'economic' ? ' · World Bank' : ' · UN Assembly');
      const sub = document.createElement('small');
      const shortDetail = cleanDetail.replace(/^(Ship|World Bank|UN Assembly)\s+/i, '');
      const capDetail = shortDetail ? shortDetail[0]!.toUpperCase() + shortDetail.slice(1) : cleanDetail;
      sub.textContent = capDetail + (delayMatch ? ' · ' + delayMatch[1] : '');
      copy.append(headline, sub);
      button.append(icon, copy);
      if (race.turn !== undefined) {
        const turn = document.createElement('span');
        turn.className = 'deadline-turn';
        turn.textContent = 'T' + race.turn;
        button.append(turn);
      }
      button.onclick = () => {
        this.open(race.path, button);
        document.getElementById('rival-races-heading')!.focus();
      };
      group.append(button);
    }
    container.append(group);
  }

  private showRaces(races: RivalDeadline[]) {
    const section = document.getElementById('rival-races')!;
    section.hidden = !races.length;
    document.getElementById('victory-overview')!.hidden = races.length > 0;
    section.querySelector('ul')!.replaceChildren(...races.map(race => {
      const row = element('li'), target = race.location;
      row.append(element('strong', race.title), element('p', race.rule));
      if (target) {
        const locate = element('button', 'Locate ' + target.name);
        locate.type = 'button';
        locate.className = 'hud-btn';
        locate.onclick = () => {
          this.opener = document.querySelector<HTMLElement>('#app canvas') ?? this.toggle;
          this.close();
          this.locate(target.pos);
        };
        row.append(locate);
      } else row.append(element('small', 'Scout the capital or obtain its location through diplomacy.'));
      return row;
    }));
  }

  open(path: Path, source: HTMLElement) {
    this.lastViewer = this.campaignKey() + '/' + this.state().civs.find(c => c.isHuman)!.id;
    this.opener = source;
    this.path = path;
    document.getElementById('victory-counsel')!.hidden = document.querySelector<HTMLDialogElement>('#advisor-council')!.open || !victoryAdvice(this.state());
    this.screen.showModal();
    this.render();
    this.screen.querySelector('.victory-scroll')!.scrollTop = 0;
  }
  close() {
    if (this.screen.open) this.screen.close();
  }
  render() {
    const state = this.state(),
      human = state.civs.find((c) => c.isHuman)!;
    if (state.winner || isEliminated(state, human)) {
      this.report.render(state,human,this.campaignKey(),this.history());
      document.getElementById('continue-conquest')!.hidden = !canContinueConquest(state);
      this.close();
      if (!this.ending.open) {
        document.getElementById('endgame-status')!.textContent = '';
        this.ending.showModal();
        document.getElementById('endgame-title')!.focus({preventScroll:true});
      }
    } else if (this.ending.open) this.ending.close();
    const tracker = document.getElementById('scenario-tracker')!;
    tracker.hidden = !state.scenarioId || !!state.winner || isEliminated(state,human);
    this.toggle.setAttribute('aria-controls',state.scenarioId ? 'scenario-atlas' : 'victory-screen');
    this.toggle.dataset.tip = state.scenarioId ? 'Review your scenario objectives and first orders.' :
      'See the ways to win. Pin one to track your progress while you play.';
    if (state.scenarioId) {
      const map = document.getElementById('pinned-victories')!;
      map.hidden = tracker.hidden;
      for (const pin of map.querySelectorAll<HTMLButtonElement>('[data-tracked-path]')) pin.hidden = true;
      tracker.querySelector('strong')!.textContent = scenarioById(state.scenarioId)!.name;
      const goal = scenarioProgress(state).find(g => !g.done);
      tracker.querySelector('span')!.textContent = goal ? goal.label + (goal.target > 1 ? ' · '+goal.value+'/'+goal.target : '') : 'End your turn to finish';
      return;
    }
    this.tracking.render(state, this.screen.open ? this.path : undefined);
    if (!this.screen.open) return;
    this.showRaces(rivalDeadlines(state, human));
    const civName = CIVS_BY_ID[human.templateId]!.name;
    document.getElementById('victory-date')!.textContent = civName + ' · Turn ' + state.turn + ' · ' + campaignDate(state);
    const overview = document.getElementById('victory-overview')!;
    overview.innerHTML = state.conquestOnly
      ? '<strong>Total conquest:</strong> Control every city to win the campaign.'
      : 'Complete <strong>any one</strong> of the four victory paths below before a rival does. Select a path to review its requirements or pin it to the map.';
    for (const button of this.screen.querySelectorAll<HTMLButtonElement>('[data-path]')) {
      const key = button.dataset.path as Path;
      button.hidden = !!state.conquestOnly && key !== 'domination';
      button.setAttribute('aria-pressed', String(this.path === key));
      button.querySelector('small')!.textContent = pathStatus(state, human, key).metric;
      button.querySelector('span')!.textContent = campaignPath(state, key).objective;
    }
    const path = campaignPath(state, this.path), report = pathStatus(state, human, this.path);
    document.getElementById('victory-objective')!.textContent = path.objective;
    const box = document.getElementById('victory-program')!;
    const ship = this.path === 'tech' && human.unlockedTechs.includes('rocketry')
      ? victoryAdvice(state,'tech')?.primary : undefined;
    const order = ship?.action;
    box.hidden = this.path === 'domination' || (this.path === 'tech' && human.unlockedTechs.includes('space_flight')) ||
      (this.path === 'economic' && economicWorth(human) >= ECONOMIC_TARGET) || (this.path === 'cultural' && human.culturalMilestones >= CULTURAL_TARGET);
    if (ship && order?.kind === 'production' &&
        (order.itemId === 'apollo_program' || BUILDINGS_BY_ID[order.itemId]?.kind === 'module')) {
      box.hidden = false;
      box.querySelector('p')!.textContent = ship.nextStep;
      const button = box.querySelector('button')!;
      button.hidden = false;
      button.textContent = 'Review ' + BUILDINGS_BY_ID[order.itemId]!.name + ' in ' + state.cities[order.cityId]!.name;
      button.onclick = () => { this.close(); this.reviewProduction(order.cityId, order.itemId); };
    } else if (!box.hidden && this.path !== 'domination') {
      const project = BUILDINGS_BY_ID[pathPrograms[this.path]]!;
      const venue = BUILDINGS_BY_ID[project.program!.venue]!;
      const cities = Object.values(state.cities).filter(c => c.ownerCivId === human.id);
      const host = cities.find(c => c.buildings.includes(venue.id));
      const city = host ?? cities.find(c => c.isCapital) ?? cities[0];
      const known = !project.unlockTech || human.unlockedTechs.includes(project.unlockTech);
      const item = host ? project : venue;
      box.querySelector('p')!.textContent = [
        project.name + ' · ' + project.cost + ' production for ' + programReward(project.id) + '.',
        this.path === 'cultural' ? 'Counts toward your next Great Person.' : '',
        !known ? 'Research ' + TECHS_BY_ID[project.unlockTech!]!.name + ' to unlock the ' + venue.name + '.' :
          !host ? 'Build a ' + venue.name + ' to host it.' :
          (host.programReadyTurn?.[project.id] ?? 0) > state.turn ? 'The ' + venue.name + ' in ' + host.name + ' rests until turn ' + host.programReadyTurn![project.id] + '.' : '',
        'Each ' + venue.name + ' rests ' + project.program!.cooldownTurns + ' turns between performances.',
      ].filter(Boolean).join(' ');
      const button = box.querySelector('button')!;
      button.hidden = !city || !known;
      button.textContent = 'Review ' + item.name + ' in ' + (city?.name ?? '');
      button.onclick = city && known ? () => { this.close(); this.reviewProduction(city.id, item.id); } : null;
    }
    document.getElementById('victory-path-name')!.textContent = path.name;
    const gpThreshold = greatPersonThreshold(human);
    document.getElementById('victory-rule')!.textContent = this.path === 'cultural'
      ? path.rule + ' Next Great Person: ' + Math.floor(human.greatPersonCulture ?? 0) + ' / ' + gpThreshold + ' empire culture.'
      : path.rule;
    document.getElementById('victory-race')!.textContent = rivalRaceText(rivalRace(state, human, this.path));
    const government = document.getElementById('victory-government')!;
    government.textContent = governmentLine(human, this.path);
    // The government that would speed this path can be adopted from here.
    const suited = suitedGovernment(human, this.path).open;
    const reform = suited && suited.id !== human.governmentId ? governmentBlock(state, human, suited.id) : undefined;
    if (reform) government.append(' ' + reform);
    else if (suited && suited.id !== human.governmentId && !state.conquestOnly) {
      const adopt = element('button', 'Adopt ' + suited.name);
      adopt.type = 'button';
      adopt.className = 'hud-btn';
      adopt.onclick = () => { this.adoptGovernment(suited.id); this.render(); };
      government.append(' ', adopt);
    }
    this.screen.querySelector<HTMLImageElement>('#victory-illustration')!.src = path.image;
    document.getElementById('victory-next')!.textContent = report.action;
    document.getElementById('victory-requirements')!.replaceChildren(...report.steps.map(step => {
      const row = element('li'), mark = element('img');
      mark.src = '/assets/ui/folio/' + (step.done ? 'checked' : 'socket') + '.webp';
      mark.alt = step.done ? 'Complete' : 'Outstanding';
      row.append(mark, element('span', step.label), element('strong', step.status));
      return row;
    }));
    const rivals = state.civs.filter(c => c !== human && c.templateId !== 'barbarians' &&
      !isEliminated(state, c) && relation(state, human.id, c.id).met);
    document.getElementById('victory-contact-note')!.hidden = rivals.length > 0;
    const standings = [human, ...rivals].map(c => ({c, report: pathStatus(state, c, this.path, human)}));
    standings.sort((a, b) => {
      if (this.path === 'tech') {
        const arrival = (a.c.arrivalTurn ?? Infinity) - (b.c.arrivalTurn ?? Infinity);
        if (arrival) return arrival;
        const assembling = Number(b.c.unlockedTechs.includes('space_flight')) - Number(a.c.unlockedTechs.includes('space_flight'));
        if (assembling) return assembling;
      }
      return b.report.measure.value - a.report.measure.value;
    });
    document.getElementById('victory-standings')!.replaceChildren(...standings.map(({c, report}) => {
      const row = element('li'), portrait = element('img'), text = element('div');
      portrait.src = '/assets/diplomacy/' + c.templateId + '.webp';
      portrait.alt = '';
      const meter = element('progress');
      meter.max = Math.max(1, report.measure.target);
      meter.value = report.measure.value;
      meter.setAttribute('aria-label', report.measure.label);
      text.append(element('strong', CIVS_BY_ID[c.templateId]!.name + (c === human ? ' · You' : '')),
        element('span', report.standing), meter);
      row.append(portrait, text);
      return row;
    }));
    this.launch.hidden = this.path !== 'tech' || !canLaunch(state, human);
  }
}
