import { isEliminated, type GameState } from '@meridian/sim-core';
import { TECH_LIST } from '@meridian/content';
import type { HistoryEntry } from '../ui/eventHistory.js';

export const hostedReports = location.hostname === 'project-meridian-11s.pages.dev' ||
  (import.meta.env.DEV && import.meta.env.VITE_ROOM_TEST === '1');
const pending = 'meridian.balance.pending.';
const preference = 'meridian.balance.enabled';
let sending = false;
let retry: number | undefined;
const discoveryTitles = new Map(TECH_LIST.map(t => [t.name+(t.kind === 'civic' ? ' researched' : ' discovered'),t.id]));

export function reportsEnabled() {
  try { return hostedReports && localStorage.getItem(preference) !== 'off'; }
  catch { return false; }
}

export function setReportsEnabled(enabled: boolean) {
  try {
    localStorage.setItem(preference, enabled ? 'on' : 'off');
    if (!enabled) for (const key of Object.keys(localStorage)) if (key.startsWith(pending)) localStorage.removeItem(key);
  } catch { /* Browser storage can be disabled. */ }
}

export async function sendPendingReports() {
  if (sending || !reportsEnabled() || !navigator.onLine) return;
  sending = true;
  clearTimeout(retry);
  retry = undefined;
  try {
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(pending)).sort()) {
      const body = localStorage.getItem(key);
      if (!body || !reportsEnabled()) continue;
      const token = key.slice(pending.length).split('.')[0]!;
      const response = await fetch('/rooms/v1/campaign-report', {method:'POST', credentials:'omit',
        headers:{'Content-Type':'application/json', Authorization:'Bearer '+token}, body, keepalive:true,
        signal:AbortSignal.timeout(12000)});
      if (!response.ok && ![400,413,415].includes(response.status)) throw new Error('Retry later');
      if (localStorage.getItem(key) === body) localStorage.removeItem(key);
    }
  } catch { retry = window.setTimeout(sendPendingReports, 60000); }
  finally { sending = false; }
  // A turn can finish while an older checkpoint is being delivered.
  if (reportsEnabled() && Object.keys(localStorage).some(k => k.startsWith(pending)) && !retry)
    void sendPendingReports();
}

export function recordCampaign(id:string, state:GameState, history:HistoryEntry[]) {
  if (!reportsEnabled() || state.sharedSeats) return;
  try {
    const player = state.civs.find(c => c.isHuman)!;
    const winner = state.civs.find(c => c.id === state.winner?.civId);
    const outcome = state.winner ? state.winner.victoryType : isEliminated(state, player) ? 'eliminated' : 'playing';
    const civs = state.civs.filter(c => c.templateId !== 'barbarians').map(c => {
      const cities = Object.values(state.cities).filter(city => city.ownerCivId === c.id);
      return {nation:c.templateId, era:c.era, gold:c.gold, cities:cities.length,
        population:cities.reduce((n,city) => n + city.population, 0),
        units:Object.values(state.units).filter(u => u.ownerCivId === c.id).length,
        culture:c.culturalMilestones, government:c.governmentId ?? null,
        research:c.activeTechId, technologies:c.unlockedTechs, modules:c.spaceshipModules.length};
    });
    const battles = {won:0, lost:0, withdrew:0, shotsHit:0, shotsMissed:0};
    const titles = new Map<string, keyof typeof battles>([['Battle won','won'],['Battle lost','lost'],
      ['Cavalry withdrew','withdrew'],['Bow shot hit','shotsHit'],['Bow shot missed','shotsMissed']]);
    const discoveries = new Map<string,number>();
    for (const event of history) {
      const kind = titles.get(event.title);
      if (kind) battles[kind]++;
      const tech = discoveryTitles.get(event.title);
      if (tech && !discoveries.has(tech)) discoveries.set(tech,event.turn);
    }
    const report = {build:document.getElementById('start-version')!.textContent!.trim(), seed:state.seed,
      difficulty:state.difficulty ?? 'Prince', scenario:state.scenarioId, world:state.campaignOptions?.worldType ?? null,
      start:state.campaignOptions?.startingForces ?? null, width:state.map.width, height:state.map.height,
      player:player.templateId, turn:state.turn, outcome, winner:winner?.templateId ?? null, civs, battles,
      discoveries:Array.from(discoveries, ([tech,turn]) => ({tech,turn}))};
    // Legacy slots have names shared across browsers. Give each local campaign its own write key.
    // The archive preserves finished campaigns. Track the optional conquest separately.
    const identity = 'meridian.balance.key.'+id+'.'+state.seed+(state.conquestOnly ? '.conquest' : '');
    let token = localStorage.getItem(identity);
    if (!token) {
      token = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2,'0')).join('');
      localStorage.setItem(identity, token);
    }
    const key = pending + token + '.' + String(state.turn).padStart(8,'0');
    const buffered = Object.keys(localStorage).filter(k => k.startsWith(pending)).sort();
    if (buffered.length >= 128 && !buffered.includes(key)) localStorage.removeItem(buffered[0]!);
    localStorage.setItem(key, JSON.stringify(report));
    void sendPendingReports();
  } catch { /* Balance reporting never interrupts play or saving. */ }
}
