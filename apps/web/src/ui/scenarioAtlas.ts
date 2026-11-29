import { CIVS_BY_ID, SCENARIOS, scenarioById, type Scenario } from '@meridian/content';
import { scenarioProgress, type GameState } from '@meridian/sim-core';
import './scenarioAtlas.css';

const byId = (id:string) => document.getElementById(id)!;
const recordKey = (id:Scenario['id']) => 'meridian.scenario.best.' + id;
function bestTurn(id:Scenario['id']) {
  try { return Number(localStorage.getItem(recordKey(id))) || undefined; } catch { return undefined; }
}
export function recordScenarioWin(id:Scenario['id'], turn:number) {
  if (turn >= (bestTurn(id) ?? Infinity)) return;
  try { localStorage.setItem(recordKey(id), String(turn)); } catch { /* The result remains in the campaign save. */ }
}

export function openScenarioAtlas(options: {start:(id:Scenario['id']) => void; initial?:Scenario['id']} | {state:GameState}) {
  const state = 'state' in options ? options.state : undefined;
  const dialog = byId('scenario-atlas') as HTMLDialogElement;
  const index = byId('atlas-index');
  const close = () => dialog.close();
  byId('atlas-close').onclick = close;
  byId('atlas-title').textContent = state ? 'Scenario orders' : 'Scenario atlas';
  byId('atlas-count').textContent = state ? '' : SCENARIOS.length + ' campaigns';
  index.hidden = !!state;
  index.replaceChildren();
  function show(s:Scenario) {
    const civ = CIVS_BY_ID[s.player]!;
    for (const tab of index.querySelectorAll('button')) tab.setAttribute('aria-pressed',String(tab.dataset.id === s.id));
    byId('atlas-name').textContent = s.name;
    byId('atlas-byline').textContent = civ.name + ' · ' + s.theme;
    (byId('atlas-art') as HTMLImageElement).src = s.image;
    byId('atlas-story').textContent = s.brief;
    byId('atlas-hint').textContent = s.hint;
    const progress = state ? scenarioProgress(state) : [];
    byId('atlas-goals').replaceChildren(...s.goals.map((goal,i) => {
      const row = document.createElement('li'), mark = document.createElement('img');
      const reading = progress[i];
      mark.src = '/assets/ui/folio/' + (reading?.done ? 'checked' : 'socket') + '.webp';
      mark.alt = reading ? reading.done ? 'Met' : 'Outstanding' : '';
      const label = document.createElement('span');
      label.textContent = goal.label + (reading && goal.target > 1 ? ' (' + reading.value + '/' + goal.target + ')' : '');
      row.append(mark,label);
      return row;
    }));
    const best = bestTurn(s.id);
    byId('atlas-record').textContent = 'Distinction by turn ' + s.distinctionTurn + (best ? ' · Best ' + best : ' · No turn limit');
    const sheet = dialog.querySelector<HTMLElement>('.atlas-brief')!;
    sheet.scrollTop = 0;
    const play = byId('atlas-play');
    play.textContent = state ? 'Return to map' : 'Play as ' + civ.name;
    play.onclick = () => { close(); if ('start' in options) options.start(s.id); };
  }
  if (!state) for (const s of SCENARIOS) {
    const tab = document.createElement('button');
    tab.className = 'hud-btn'; tab.dataset.id = s.id;
    const name = document.createElement('strong'), theme = document.createElement('small');
    const best = bestTurn(s.id);
    name.textContent = s.name;
    theme.textContent = s.theme + (best ? best <= s.distinctionTurn ? ' · Distinction' : ' · Completed' : '');
    tab.append(name,theme); tab.onclick = () => show(s); index.append(tab);
  }
  const id = state?.scenarioId ?? ('initial' in options ? options.initial : undefined);
  show(id ? scenarioById(id)! : SCENARIOS[0]!);
  dialog.showModal();
  if (!state) index.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
}
