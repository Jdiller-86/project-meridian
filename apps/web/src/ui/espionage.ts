import { CIVS_BY_ID, ESPIONAGE as rules } from '@meridian/content';
import { knowsCity, SPY_MISSIONS, spyPreview, type Civilization, type GameCommand, type GameState, type SimEvent, type SpyMission } from '@meridian/sim-core';

const operations: Record<SpyMission, { name: string; icon: string; effect: (n: number) => string }> = {
  payroll: { name: 'Intercept payroll', icon: 'ui/yields/trade.webp', effect: n => 'Divert ' + n + ' gold of this city’s takings to your treasury' },
  research: { name: 'Copy research', icon: 'diplomacy/survey-charts.webp', effect: n => 'Add ' + n + ' science to your discovery' },
  sabotage: { name: 'Disrupt workshop', icon: 'ui/yields/production.webp', effect: n => 'Remove ' + n + ' invested production' },
};

type Report = Extract<SimEvent, { type: 'SPY_RESOLVED' }>;
export function spyReport(state: GameState, event: Report, viewer: string) {
  const city = state.cities[event.cityId]!.name;
  if (viewer === event.civId) {
    if (!event.success) return 'Your spy was caught in ' + city + '. The court holds a grievance for ' + rules.grievanceTurns + ' turns.';
    const result = { payroll: 'Recovered ' + event.amount + ' gold', research: 'Copied ' + event.amount + ' science',
      sabotage: 'Removed ' + event.amount + ' production' };
    return result[event.mission] + ' in ' + city + '.';
  }
  if (viewer !== event.rivalId) return '';
  if (!event.success) {
    const actor = state.civs.find(c => c.id === event.civId)!;
    return 'The watch in ' + city + ' caught a spy from ' + CIVS_BY_ID[actor.templateId]!.name + '.';
  }
  const loss = { payroll: event.amount + ' gold went missing.', research: 'Foreign hands copied research from your archives.',
    sabotage: 'Workshop sabotage cost ' + event.amount + ' production.' };
  return city + ' · ' + loss[event.mission];
}

export function renderEspionage(state: GameState, human: Civilization, rival: Civilization,
  dispatch: (order: GameCommand) => SimEvent[] | undefined) {
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === rival.id && knowsCity(human, c, state.map.width))
    .sort((a,b) => Number(b.isCapital) - Number(a.isCapital) || a.name.localeCompare(b.name));
  const choices = document.getElementById('spy-cities')!;
  const actions = document.getElementById('spy-orders')!;
  const brief = document.getElementById('spy-brief')!;
  const report = document.getElementById('spy-report')!;
  const choose = (id?: string) => {
    const city = cities.find(c => c.id === id) ?? cities[0];
    choices.dataset.city = city?.id ?? '';
    choices.replaceChildren();
    actions.replaceChildren();
    brief.textContent = '';
    if (!human.unlockedTechs.includes(rules.unlockTech)) { brief.textContent = 'Research Writing to recruit a spy.'; return; }
    if (!city) { brief.textContent = 'Find one of this court’s cities on the map to plan an operation.'; return; }
    for (const target of cities) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'hud-btn';
      button.textContent = target.name;
      button.setAttribute('aria-pressed', String(target === city));
      button.onclick = () => { report.textContent = ''; choose(target.id); choices.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus(); };
      choices.append(button);
    }
    const orders = SPY_MISSIONS.map(mission => {
      const order = { type: 'SPY_MISSION' as const, civId: human.id, rivalId: rival.id, cityId: city.id, mission };
      return { order, preview: spyPreview(state, order) };
    });
    const reason = orders[0]!.preview.reason;
    if (reason && orders.every(o => o.preview.reason === reason)) { brief.textContent = reason; return; }
    const odds = orders.find(o => !o.preview.reason)?.preview.odds;
    brief.textContent = odds === undefined ? 'No operation is available here this turn.' : rules.fee + ' gold per attempt · ' + odds + '% success' +
      (city.buildings.includes(rules.defenseBuilding) ? ' with a Courthouse on watch.' : '.') +
      ' If caught, lose ' + rules.grievance + ' opinion for ' + rules.grievanceTurns + ' turns. Your spy office can act every ' + rules.recoveryTurns + ' turns.';
    for (const { order, preview } of orders) {
      const op = operations[order.mission];
      const row = document.createElement('div'), btn = document.createElement('button'), detail = document.createElement('small');
      btn.type = 'button'; btn.className = 'hud-btn'; btn.disabled = !!preview.reason;
      const icon = document.createElement('img'); icon.alt = ''; icon.src = '/assets/' + op.icon;
      btn.append(icon, op.name);
      detail.id = 'spy-' + order.mission + '-effect';
      detail.textContent = preview.reason || op.effect(preview.amount) + '.';
      btn.setAttribute('aria-describedby', detail.id);
      btn.onclick = () => {
        const events = dispatch(order);
        const result = events?.find(e => e.type === 'SPY_RESOLVED');
        report.textContent = result ? spyReport(state, result, human.id) :
          events?.find(e => e.type === 'COMMAND_REJECTED')?.reason ?? 'Wait for your turn.';
        report.focus({ preventScroll: true });
      };
      row.append(btn, detail); actions.append(row);
    }
  };
  choose(choices.dataset.city);
}
