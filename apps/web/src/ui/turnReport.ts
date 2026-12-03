import { TECHS_BY_ID } from '@meridian/content';
import { computeCityYields, computeEmpireIncome, researchCost, type GameState } from '@meridian/sim-core';
import { inTurns, productionForecast, turnsToFinish } from './cityPlanning.js';
import { victoryAdvice } from './victoryAdvice.js';
import { paths } from './victoryPaths.js';
import type { HistoryEntry } from './eventHistory.js';

export function recentReports(history: HistoryEntry[], turn: number) {
  return history.filter(entry => entry.turn >= turn - 1 && entry.turn <= turn);
}

export function upcomingProjects(state: GameState) {
  const player = state.civs.find(civ => civ.isHuman)!;
  const projects: { label: string; turns: number }[] = [];
  for (const city of Object.values(state.cities)) {
    if (city.ownerCivId !== player.id || !city.productionQueue.length) continue;
    const project = productionForecast(state, city, player, computeCityYields(state, city).prod);
    if (project.turns !== null) projects.push({label: city.name + ' · ' + project.label, turns: project.turns});
  }
  const tech = player.activeTechId && TECHS_BY_ID[player.activeTechId];
  if (tech) {
    const turns = turnsToFinish(researchCost(player, tech, state), player.techProgress, computeEmpireIncome(state, player).science);
    if (turns !== null) projects.push({label: 'Research · ' + tech.name, turns});
  }
  return projects.sort((a,b) => a.turns - b.turns || a.label.localeCompare(b.label)).slice(0, 3);
}

// Called with the viewing seat's journal, including on shared tables and after loading a save.
export function renderTurnReport(state: GameState, recent: HistoryEntry[], openCounsel: () => void, openCity: (id:string) => void) {
  const fragment = document.createDocumentFragment();
  const add = (label: string, lines: {title: string; body: string; cityId?:string}[]) => {
    if (!lines.length) return;
    const heading = document.createElement('h3'), list = document.createElement('ol');
    heading.textContent = label;
    for (const line of lines) {
      const row = document.createElement('li'), title = document.createElement('strong');
      title.textContent = line.title;
      row.append(title);
      if (line.body) {
        const detail = document.createElement('p');
        detail.textContent = line.body;
        row.append(detail);
      }
      if (line.cityId) {
        const city = state.cities[line.cityId];
        if (city && city.ownerCivId === state.civs.find(c => c.isHuman)?.id) {
          const button = document.createElement('button');
          button.className = 'counsel-link';
          button.textContent = 'Review ' + city.name;
          button.onclick = () => openCity(city.id);
          row.append(button);
        }
      }
      list.append(row);
    }
    fragment.append(heading, list);
  };
  const entries = [...recent].reverse();
  const developments = entries.filter(entry => entry.victoryPath);
  add('Victory developments', developments);
  const viewer = state.civs.find(c=>c.isHuman)!;
  if (developments.some(entry => entry.civIds?.includes(viewer.id))) {
    const advice = victoryAdvice(state);
    if (advice) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'counsel-link';
      link.textContent = 'Ask the High Council about ' + paths[advice.primary.path].name;
      link.onclick = openCounsel;
      fragment.append(link);
    }
  }
  add('Coming up at current output', upcomingProjects(state).map(({label, turns}) => ({
    title: label, body: inTurns(turns),
  })));
  add('Foreign affairs', entries.filter(entry => !entry.victoryPath && entry.diplomatic));
  add('Campaign news', entries.filter(entry => !entry.victoryPath && !entry.diplomatic));
  if (!recent.length) {
    const quiet = document.createElement('p');
    quiet.textContent = 'No new events since last turn.';
    fragment.append(quiet);
  }
  return fragment;
}
