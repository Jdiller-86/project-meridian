import { CIVS_BY_ID } from '@meridian/content';
import {
  canContinueConquest,
  canLaunch,
  isEliminated,
  relation,
  type GameState,
} from '@meridian/sim-core';

import { campaignYear } from './campaignYear.js';
import { paths, pathStatus, type Path } from './victoryPaths.js';
import { VictoryTracking } from './victoryTracking.js';
import './victoryScreen.css';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export class VictoryPanel {
  private readonly screen = document.querySelector<HTMLDialogElement>('#victory-screen')!;
  private path: Path = 'domination';
  private readonly tracking: VictoryTracking;
  private opener?: HTMLElement;
  private readonly toggle = document.getElementById('btn-victory')!;
  private readonly ending = document.querySelector<HTMLDialogElement>('#endgame')!;
  private readonly launch = document.querySelector<HTMLButtonElement>('#launch-ship')!;
  constructor(
    private readonly state: () => GameState,
    launch: () => void,
    restart: () => void,
    continueConquest: () => void,
    campaignKey: () => string,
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
    this.toggle.onclick = () => {
      const human = this.state().civs.find(c => c.isHuman)!;
      const path = this.state().conquestOnly ? 'domination' :
        canLaunch(human) || human.arrivalTurn !== undefined ? 'tech' : this.path;
      this.open(path, this.toggle);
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
  private open(path: Path, source: HTMLElement) {
    this.opener = source;
    this.path = path;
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
      const winner = state.civs.find(c => c.id === state.winner?.civId);
      const cities = Object.values(state.cities).filter((c) => c.ownerCivId === human.id);
      const won = winner?.id === human.id;
      document.getElementById('endgame-title')!.textContent = won ? 'Victory' : 'Defeat';
      this.ending.querySelector<HTMLImageElement>('.victory-seal')!.src =
        won ? '/assets/ui/icons/frames/victory.png' : '/assets/events/defeat.webp';
      document.getElementById('endgame-summary')!.textContent =
        state.winner && winner ? CIVS_BY_ID[winner.templateId]!.name +
        ' won ' +
        (state.winner.victoryType === 'economic' ? 'an ' : 'a ') +
        paths[state.winner.victoryType].name.toLowerCase() +
        ' victory on turn ' +
        (state.victoryTurn ?? state.turn) +
        '.' : 'Your civilization has been eliminated on turn ' + state.turn + '.';
      const canContinue = canContinueConquest(state);
      document.getElementById('continue-conquest')!.hidden = !canContinue;
      const conquest = document.getElementById('endgame-conquest')!;
      conquest.hidden = !canContinue;
      if (canContinue) {
        const total = Object.keys(state.cities).length;
        conquest.textContent = 'You control ' + cities.length + ' of ' + total +
          ' cities. Continue this campaign until one civilization controls them all.';
        if (state.winner?.victoryType === 'domination')
          document.getElementById('endgame-summary')!.textContent = 'This save recorded a victory under the earlier domination rules.';
      }
      document.getElementById('empire-stats')!.replaceChildren(
        ...[
          [cities.length, 'Cities'],
          [cities.reduce((n, c) => n + c.population, 0), 'Population'],
          [human.gold.toLocaleString(), 'Gold'],
          [human.unlockedTechs.length, 'Technologies'],
          [human.culturalMilestones, 'Milestones'],
          [Object.values(state.units).filter((u) => u.ownerCivId === human.id).length, 'Units'],
        ].map(([value, label]) => {
          const stat = element('p');
          stat.append(element('span', String(value)), String(label));
          return stat;
        }),
      );
      this.close();
      if (!this.ending.open) {
        document.getElementById('endgame-status')!.textContent = '';
        this.ending.showModal();
      }
    } else if (this.ending.open) this.ending.close();
    this.tracking.render(state, this.screen.open ? this.path : undefined);
    if (!this.screen.open) return;
    const civName = CIVS_BY_ID[human.templateId]!.name;
    document.getElementById('victory-date')!.textContent = civName + ' · Turn ' + state.turn + ' · ' + campaignYear(state.turn);
    for (const button of this.screen.querySelectorAll<HTMLButtonElement>('[data-path]')) {
      const key = button.dataset.path as Path;
      button.hidden = !!state.conquestOnly && key !== 'domination';
      button.setAttribute('aria-pressed', String(this.path === key));
      button.querySelector('small')!.textContent = pathStatus(state, human, key).metric;
    }
    const path = paths[this.path], report = pathStatus(state, human, this.path);
    document.getElementById('victory-path-name')!.textContent = path.name;
    document.getElementById('victory-rule')!.textContent = path.rule;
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
    const standings = [human, ...rivals].map(c => ({c, report: pathStatus(state, c, this.path)}));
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
    this.launch.hidden = this.path !== 'tech' || !canLaunch(human);
  }
}
