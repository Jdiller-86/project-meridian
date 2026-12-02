import { TECHS_BY_ID } from '@meridian/content';
import { canLaunch, CULTURAL_TARGET, ECONOMIC_TARGET, researchCost, victoryStageReport, type Civilization, type GameState } from '@meridian/sim-core';
import { campaignPath, paths, pathStatus, type Path } from './victoryPaths.js';

type Stage = ReturnType<typeof victoryStageReport>[Path][number];
const keys = Object.keys(paths) as Path[];
const count = (n: number) => n.toLocaleString('en-US');
function progress(stage: Stage) {
  if (stage.earned) return 'Earned';
  if (stage.value >= stage.target) return 'Ready to record';
  if (stage.metric === 'cityShare') return stage.value + '% / ' + stage.target + '%';
  return stage.target === 1 ? 'Outstanding' : count(stage.value) + ' / ' + count(stage.target);
}

function currentGoal(stages: Stage[], path: Path, civ: Civilization, state: GameState) {
  if (state.conquestOnly || (path === 'tech' && (canLaunch(state, civ) || civ.arrivalTurn !== undefined)) ||
      (path === 'cultural' && civ.culturalMilestones >= CULTURAL_TARGET) ||
      (path === 'economic' && civ.gold >= ECONOMIC_TARGET && civ.unlockedTechs.includes('economics'))) return;
  const stage = stages.find(s => !s.earned && s.value < s.target);
  if (!stage) return;
  const target = TECHS_BY_ID[stage.metric];
  if (target) {
    const options = new Set<string>();
    const visited = new Set<string>(civ.unlockedTechs);
    function visit(id: string) {
      if (visited.has(id)) return;
      visited.add(id);
      const missing = TECHS_BY_ID[id]!.prerequisites.filter(p => !civ.unlockedTechs.includes(p));
      if (missing.length) missing.forEach(visit);
      else options.add(id);
    }
    visit(target.id);
    const id = civ.activeTechId && options.has(civ.activeTechId) ? civ.activeTechId : options.values().next().value;
    if (id) {
      const study = TECHS_BY_ID[id]!;
      const tally = civ.activeTechId === id ? ' · ' + count(civ.techProgress) + ' / ' + count(researchCost(civ, study, state)) + ' science' : '';
      return { stage, title: 'Research ' + study.name + tally, hint: id === target.id ? stage.hint :
        study.name + ' is available on the research path to ' + target.name + '.' };
    }
  }
  return {stage, title: stage.label + (stage.target > 1 ? ' · ' + progress(stage) : ''), hint: stage.hint};
}

export class VictoryTracking {
  private readonly map = document.getElementById('pinned-victories')!;
  private readonly pin = document.querySelector<HTMLButtonElement>('#victory-pin')!;
  private readonly stages = document.querySelector<HTMLDetailsElement>('#victory-stages')!;
  private pinned = new Set<Path>();
  private storageKey = '';
  private selected: Path = 'domination';
  private state?: GameState;
  private report?: ReturnType<typeof victoryStageReport>;
  constructor(private campaignKey: () => string, open: (path: Path, source: HTMLButtonElement) => void) {
    for (const path of keys) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.trackedPath = path;
      button.className = 'hud-btn';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', 'victory-screen');
      const stepsList = document.createElement('ul');
      stepsList.className = 'pinned-steps';
      button.append(document.createElement('strong'), document.createElement('span'), stepsList);
      button.querySelector('strong')!.textContent = paths[path].name;
      button.onclick = () => open(path, button);
      this.map.append(button);
    }
    this.pin.onclick = () => {
      if (this.pinned.has(this.selected)) this.pinned.delete(this.selected);
      else this.pinned.add(this.selected);
      try { localStorage.setItem(this.storageKey, JSON.stringify([...this.pinned])); } catch { /* Works for this session. */ }
      this.render(this.state!, this.selected);
    };
  }

  firstPin(): Path | undefined { return this.pinned.values().next().value; }

  render(state: GameState, selected?: Path) {
    const human = state.civs.find(c => c.isHuman)!;
    const storageKey = 'meridian.victory-pins.' + this.campaignKey() + '.' + human.id;
    if (this.storageKey !== storageKey) {
      this.storageKey = storageKey;
      this.pinned = new Set();
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
        if (Array.isArray(saved)) this.pinned = new Set(keys.filter(k => saved.includes(k)));
      } catch { /* New campaign or unavailable storage. */ }
    }
    if (this.state !== state) { this.state = state; this.report = undefined; }
    this.map.hidden = !!state.winner || !keys.some(k => this.pinned.has(k) && (!state.conquestOnly || k === 'domination'));
    if (!selected && this.map.hidden) return;
    const report = this.report ??= victoryStageReport(state, human);
    for (const button of this.map.querySelectorAll<HTMLButtonElement>('[data-tracked-path]')) {
      const key = button.dataset.trackedPath as Path;
      button.hidden = !this.pinned.has(key) || (!!state.conquestOnly && key !== 'domination');
      if (button.hidden) continue;
      const status = pathStatus(state, human, key);
      const caption = currentGoal(report[key], key, human, state)?.title ?? status.action;
      const label = button.querySelector('span')!;
      if (label.textContent !== caption) label.textContent = caption;
      const list = button.querySelector<HTMLUListElement>('.pinned-steps')!;
      list.replaceChildren(...status.steps.map(step => {
        const li = document.createElement('li');
        if (step.done) li.dataset.done = '';
        const item = document.createElement('em'), stat = document.createElement('b');
        item.textContent = step.label;
        stat.textContent = step.status;
        li.append(item, stat);
        return li;
      }));
    }
    if (!selected) return;
    this.selected = selected;
    for (const tab of document.querySelectorAll<HTMLButtonElement>('#victory-paths [data-path]')) {
      const pinned = this.pinned.has(tab.dataset.path as Path);
      tab.toggleAttribute('data-pinned', pinned);
      if (pinned) tab.setAttribute('aria-description','Pinned to map');
      else tab.removeAttribute('aria-description');
    }
    const stages = report[selected], goal = currentGoal(stages, selected, human, state);
    const pinned = this.pinned.has(selected);
    this.pin.setAttribute('aria-pressed', String(pinned));
    this.pin.setAttribute('aria-label', (pinned ? 'Unpin ' : 'Pin ') + paths[selected].name + (pinned ? ' from map' : ' to map'));
    this.pin.querySelector('span')!.textContent = pinned ? 'Pinned to map' : 'Pin to map';
    document.getElementById('victory-goal-label')!.textContent = goal ? 'Current goal' : 'Final objective';
    document.getElementById('victory-goal')!.textContent = goal?.title ?? campaignPath(state, selected).objective;
    document.getElementById('victory-goal-hint')!.textContent = goal?.hint ?? '';
    this.stages.querySelector('summary span')!.textContent = 'Campaign milestones · ' + stages.filter(s => s.earned).length + ' of ' + stages.length + ' earned';
    this.stages.querySelector('ol')!.replaceChildren(...stages.map(stage => {
      const row = document.createElement('li'), label = document.createElement('span'), status = document.createElement('strong');
      if (stage.earned) row.dataset.earned = '';
      if (stage === goal?.stage) row.setAttribute('aria-current','step');
      label.textContent = stage.label; status.textContent = progress(stage);
      row.append(label,status);
      return row;
    }));
  }

}
