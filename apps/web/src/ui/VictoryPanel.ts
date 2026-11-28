import { BUILDINGS_BY_ID, CIVS_BY_ID } from '@meridian/content';
import {
  canContinueConquest,
  canLaunch,
  isEliminated,
  CULTURAL_TARGET,
  ECONOMIC_TARGET,
  MODULES,
  relation,
  victoryProgress,
  type GameState,
} from '@meridian/sim-core';

const labels = {
  domination: 'Domination',
  tech: 'Technology',
  economic: 'Economic',
  cultural: 'Cultural',
};
const element = (tag: 'p' | 'h3' | 'section' | 'span', text = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};

export class VictoryPanel {
  private readonly drawer = document.getElementById('victory-drawer')!;
  private readonly toggle = document.getElementById('btn-victory')!;
  private readonly ending = document.querySelector<HTMLDialogElement>('#endgame')!;
  private readonly launch = document.querySelector<HTMLButtonElement>('#launch-ship')!;
  constructor(
    private readonly state: () => GameState,
    launch: () => void,
    restart: () => void,
    continueConquest: () => void,
  ) {
    this.toggle.onclick = () => (this.drawer.hidden ? this.open() : this.close());
    document.getElementById('victory-close')!.onclick = () => this.close();
    this.drawer.onkeydown = (e) => {
      if (e.key === 'Escape') this.close();
    };
    this.launch.onclick = launch;
    document.getElementById('continue-conquest')!.onclick = continueConquest;
    document.getElementById('new-campaign')!.onclick = restart;
    this.ending.oncancel = (event) => event.preventDefault();
  }
  close() {
    if (this.drawer.hidden) return;
    this.drawer.hidden = true;
    this.drawer.dispatchEvent(new Event('close'));
    this.toggle.setAttribute('aria-expanded', 'false');
    (this.toggle.getClientRects().length ? this.toggle : document.getElementById('btn-actions'))?.focus();
  }
  private open() {
    this.drawer.hidden = false;
    this.toggle.setAttribute('aria-expanded', 'true');
    this.render();
    document.getElementById('victory-close')!.focus();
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
        labels[state.winner.victoryType].toLowerCase() +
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
      if (!this.ending.open) {
        document.getElementById('endgame-status')!.textContent = '';
        this.ending.showModal();
      }
    } else if (this.ending.open) this.ending.close();
    if (this.drawer.hidden) return;
    const cities = Object.values(state.cities);
    const content = document.getElementById('victory-tracks')!;
    content.replaceChildren();
    for (const civ of state.civs.filter(
      (c) =>
        c.templateId !== 'barbarians' && !isEliminated(state, c) && (c.id === human.id || relation(state, human.id, c.id).met),
    )) {
      const section = element('section');
      section.append(
        element('h3', CIVS_BY_ID[civ.templateId]!.name + (civ === human ? ' · You' : '')),
      );
      const owned = cities.filter((c) => c.ownerCivId === civ.id);
      const progress = victoryProgress(state, civ);
      const bank = owned.find((c) => c.productionQueue[0]?.id === 'world_bank');
      const details = {
        domination: `${owned.length}/${cities.length} cities controlled` +
          (cities.length > 0 && owned.length === cities.length && progress.domination < 1 ? ' · Rivals still settling' : ''),
        tech:
          civ.arrivalTurn === undefined
            ? civ.unlockedTechs.length +
              ' techs · ' +
              civ.spaceshipModules.length +
              '/' +
              MODULES.length +
              ' modules'
            : 'Arrival in ' + Math.max(0, civ.arrivalTurn - state.turn) + ' turns',
        economic:
          civ.gold.toLocaleString() +
          '/' +
          ECONOMIC_TARGET.toLocaleString() +
          ' gold' +
          (bank
            ? ' · World Bank ' + (bank.bankTurns ?? 0) + '/' + BUILDINGS_BY_ID.world_bank!.cost + ' turns'
            : civ.gold >= ECONOMIC_TARGET
              ? ' · Build World Bank in capital'
              : ''),
        cultural:
          civ.culturalMilestones +
          '/' +
          CULTURAL_TARGET +
          ' milestones' +
          (owned.some((c) => c.wonders?.includes('united_nations'))
            ? ' · United Nations built'
            : civ.culturalMilestones >= CULTURAL_TARGET
              ? ' · Build United Nations'
              : ''),
      };
      for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
        if (state.conquestOnly && key !== 'domination') continue;
        const row = element('p'),
          bar = document.createElement('progress');
        bar.max = 1;
        bar.value = progress[key];
        bar.setAttribute('aria-label', CIVS_BY_ID[civ.templateId]!.name + ' ' + labels[key]);
        row.append(element('span', labels[key]), element('span', details[key]), bar);
        section.append(row);
      }
      content.append(section);
    }
    this.launch.hidden = !!state.conquestOnly || !canLaunch(human);
  }
}
