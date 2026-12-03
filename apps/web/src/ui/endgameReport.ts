import { recordScenarioWin } from './scenarioAtlas.js';
import { scenarioById, BUILDINGS_BY_ID, CIVS_BY_ID } from '@meridian/content';
import { scenarioProgress, canContinueConquest, computeEmpireIncome, isEliminated, sampleCampaign,
  type CampaignSample, type Civilization, type GameState } from '@meridian/sim-core';
import { campaignTurningPoints, type HistoryEntry } from './eventHistory.js';
import { campaignDate } from './campaignYear.js';
import { paths, pathStatus, type Path } from './victoryPaths.js';
import './endgameReport.css';

type NationSample = CampaignSample['nations'][string];
const metrics = {population:'Population', cities:'Cities', gold:'Treasury', discoveries:'Discoveries'} as const;
const categories = ['Empire','Economy','Armed forces','Knowledge & culture','Victory paths'] as const;
type Category = typeof categories[number];
const ink = ['#76362d','#27544b','#364b78','#825c19','#6f4372','#54472d'];
const nameOf = (c: Civilization) => CIVS_BY_ID[c.templateId]!.name;
const number = (n: number) => n.toLocaleString('en-US');
const byId = (id: string) => document.getElementById(id)!;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag); node.textContent = text; return node;
}

function table(id: string, header: string[], rows: (string | number)[][]) {
  const head = el('thead'), body = el('tbody'), tr = el('tr');
  for (const label of header) { const th = el('th',label); th.scope = 'col'; tr.append(th); }
  head.append(tr);
  for (const [label,...values] of rows) {
    const row = el('tr'), th = el('th',String(label)); th.scope = 'row'; row.append(th);
    for (const value of values) row.append(el('td',typeof value === 'number' ? number(value) : value));
    body.append(row);
  }
  byId(id).replaceChildren(head,body);
}

function nationStats(state: GameState, civ: Civilization, category: Category): Record<string, number | string> {
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const units = Object.values(state.units).filter(u => u.ownerCivId === civ.id);
  switch (category) {
    case 'Empire': return {Cities:cities.length, Population:cities.reduce((n,c) => n+c.population,0),
      'Land & sea tiles':state.map.tiles.filter(t => t.ownerCivId === civ.id).length,
      Buildings:cities.reduce((n,c) => n+c.buildings.length,0),
      'Wonders held':cities.reduce((n,c) => n+(c.wonders ?? []).filter(id => BUILDINGS_BY_ID[id]?.kind === 'wonder').length,0)};
    case 'Economy': {
      const income = computeEmpireIncome(state,civ);
      return {Treasury:civ.gold,'Gold per turn':income.gold,'Science per turn':income.science,
        'Active trade routes':cities.reduce((n,c) => n+(c.tradeRoutes?.length ?? 0),0)};
    }
    case 'Armed forces': return {'Units in field':units.length,'Armies':units.filter(u => u.isArmy).length,
      'Veteran units':units.filter(u => u.veteranTier > 0).length,'Fortified units':units.filter(u => u.fortified).length,
      'Units aboard ships':units.filter(u => u.transportId).length,
      'Battles won by surviving units':units.reduce((total,u) => total + u.winsCount,0)};
    case 'Knowledge & culture': return {Discoveries:civ.unlockedTechs.length,'Cultural milestones':civ.culturalMilestones,
      'Culture in cities':cities.reduce((n,c) => n+c.cultureTotal,0),'Ship modules':civ.spaceshipModules.length,
      'Great People':civ.greatPeople ?? 0,'Victory stages earned':civ.victoryStages?.length ?? 0};
    case 'Victory paths': return Object.fromEntries((Object.keys(paths) as Path[]).filter(path => !state.conquestOnly || path === 'domination')
      .map(path => [paths[path].name,pathStatus(state,civ,path).standing]));
  }
}

function options<T extends string>(id: string, items: readonly T[], current: T, label: (key:T) => string, pick:(key:T) => void) {
  const group = byId(id);
  group.replaceChildren(...items.map(key => {
    const b = el('button',label(key)); b.className = 'hud-btn'; b.setAttribute('aria-pressed',String(key === current));
    b.onclick = () => {
      for (const sibling of group.querySelectorAll('button')) sibling.setAttribute('aria-pressed',String(sibling === b));
      pick(key);
    };
    return b;
  }));
}

function drawHistory(samples: CampaignSample[], nations: Civilization[], metric: keyof NationSample) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 740 170');
  svg.setAttribute('aria-hidden','true');
  const top = Math.max(1,...samples.flatMap(s => nations.map(c => s.nations[c.id]?.[metric] ?? 0)));
  const first = samples[0]!.turn, last = samples.at(-1)!.turn;
  const x = (turn: number) => 58 + 664*(turn-first)/(last-first);
  const y = (value: number) => 139 - 122*value/top;
  function line(points: string, color: string, width: string) {
    const node = document.createElementNS(ns,'polyline');
    node.setAttribute('points',points); node.setAttribute('fill','none'); node.setAttribute('stroke',color);
    node.setAttribute('stroke-width',width); node.setAttribute('vector-effect','non-scaling-stroke'); svg.append(node);
  }
  function label(text: string, px:number, py:number, align:string) {
    const node = document.createElementNS(ns,'text'); node.textContent = text;
    node.setAttribute('x',String(px)); node.setAttribute('y',String(py)); node.setAttribute('text-anchor',align); svg.append(node);
  }
  for (const tick of [...new Set([0,Math.round(top/2),top])]) {
    line('58,'+y(tick)+' 722,'+y(tick),'#b6a27d','1'); label(number(tick),51,y(tick)+4,'end');
  }
  label('Turn '+first,58,162,'start'); label('Turn '+last,722,162,'end');
  nations.forEach((c,i) => {
    const known = samples.filter(s => s.nations[c.id]);
    line(known.map(s => x(s.turn)+','+y(s.nations[c.id]![metric])).join(' '),ink[i % ink.length]!,'2.5');
  });
  return svg;
}

export class EndgameReport {
  private page = 'result';
  private category: Category = 'Empire';
  private metric: keyof NationSample = 'population';
  private key = '';
  render(state: GameState, human: Civilization, campaign: string, history: HistoryEntry[]) {
    const winner = state.civs.find(c => c.id === state.winner?.civId);
    const scenario = state.scenarioId ? scenarioById(state.scenarioId) : undefined;
    const path = state.winner?.victoryType === 'scenario' ? undefined : state.winner?.victoryType, turn = state.victoryTurn ?? state.turn;
    const key = [campaign,state.seed,human.id,path,turn,state.conquestOnly].join('/');
    if (key !== this.key || !document.querySelector<HTMLDialogElement>('#endgame')!.open) {
      this.page = 'result'; this.category = 'Empire'; this.metric = 'population'; this.key = key;
    }
    // An eliminated multiplayer seat can still be followed by live rival turns.
    const privateSeat = !!state.sharedSeats && !winner;
    const nations = state.civs.filter(c => c.templateId !== 'barbarians' && (!privateSeat || c.id === human.id))
      .sort((a,b) => Number(b === winner)-Number(a === winner) || nameOf(a).localeCompare(nameOf(b)));
    const won = winner === human;
    if (scenario && won) recordScenarioWin(scenario.id,turn);
    byId('endgame-scenarios').hidden = !scenario;
    const title = scenario && won ? scenario.name + ' complete' : won && path ? paths[path].name + ' victory' : 'Defeat';
    byId('endgame-title').textContent = title;
    byId('endgame-date').textContent = campaignDate(state,turn) + ' · Turn ' + turn + (state.difficulty ? ' · ' + state.difficulty : '');
    const summary = won ? nameOf(human)+' · '+CIVS_BY_ID[human.templateId]!.leader : winner && path ? nameOf(winner) + ' won ' + (path === 'economic' ? 'an ' : 'a ') + paths[path].name.toLowerCase() + ' victory.' :
      nameOf(human) + ' has been eliminated. No civilization had secured victory at the time of your defeat.';
    byId('endgame-summary').textContent = scenario && won ? scenario.ending + (turn <= scenario.distinctionTurn ? ' You earned a distinction by finishing by turn ' + scenario.distinctionTurn + '.' : '') : summary;
    document.querySelector<HTMLImageElement>('#endgame .victory-seal')!.src = won ? '/assets/ui/icons/frames/victory.png' : '/assets/events/defeat.webp';
    const painting = byId('outcome-painting') as HTMLImageElement;
    painting.src = scenario ? scenario.image : path ? paths[path].image : '/assets/diplomacy/'+human.templateId+'.webp';
    byId('result-heading').textContent = scenario ? 'Scenario objectives' : path ? 'The winning conditions' : 'Your final position';
    byId('result-rule').textContent = scenario ? scenario.brief : path ? paths[path].objective : 'A civilization is eliminated when it loses its last city, or its last founding settler before establishing a city.';
    const steps = scenario ? scenarioProgress(state).map(g => ({...g,status:g.target > 1 ? g.value+'/'+g.target : g.done ? 'Met' : 'Outstanding'})) : winner && path ? pathStatus(state,winner,path).steps : [];
    byId('result-criteria').replaceChildren(...steps.map(step => {
      const li = el('li'), img = el('img'); img.src = '/assets/ui/folio/'+(step.done?'checked':'socket')+'.webp';
      img.alt = step.done?'Met':'Outstanding'; li.append(img,el('span',step.label),el('strong',step.status)); return li;
    }));
    const owned = Object.values(state.cities).filter(c => c.ownerCivId === human.id);
    const turningPoints = campaignTurningPoints(history,human.id);
    const turns = byId('result-turns');
    turns.hidden = !turningPoints.length;
    turns.querySelector('ol')!.replaceChildren(...turningPoints.map(entry => {
      const item = el('li'), link = el('a','Turn ' + entry.turn + ' · ' + entry.title);
      link.href = '#chronicle-turn-' + entry.turn;
      link.setAttribute('aria-haspopup','dialog');
      item.append(link,el('p',entry.body));
      return item;
    }));
    const conquest = byId('endgame-conquest');
    conquest.hidden = !canContinueConquest(state);
    conquest.textContent = (path === 'domination' && winner && !pathStatus(state,winner,path).steps.every(s => s.done)
      ? 'This victory was recorded under earlier domination rules. ' : '') +
      'You control '+owned.length+' of '+Object.keys(state.cities).length+' cities. Continue conquest to play for the remaining cities.';
    byId('result-nations-label').textContent = privateSeat ? 'Your civilization' : 'Civilizations at the finish';
    byId('result-nations').replaceChildren(...nations.map(c => {
      const li = el('li'), img = el('img'), copy = el('div'); img.src='/assets/diplomacy/'+c.templateId+'.webp'; img.alt='';
      const status = c === winner ? 'Victor' : isEliminated(state,c) ? 'Eliminated' : 'Survived';
      copy.append(el('strong',nameOf(c)+(c === human?' · You':'')),el('span',path ? pathStatus(state,c,path).standing : CIVS_BY_ID[c.templateId]!.leader));
      li.append(img,copy,el('small',status)); return li;
    }));
    const snap = sampleCampaign(state), own = snap.nations[human.id]!;
    byId('empire-stats').replaceChildren(...Object.entries({Cities:own.cities,Population:own.population,Gold:own.gold,Discoveries:own.discoveries,
      Milestones:human.culturalMilestones,Units:Object.values(state.units).filter(u => u.ownerCivId === human.id).length}).map(([label,value]) => {
      const stat = el('p'); stat.append(el('span',number(value)),label); return stat;
    }));
    const comparisons = () => {
      const stats = nations.map(c => nationStats(state,c,this.category));
      table('nation-table',['Statistic',...nations.map(c => nameOf(c)+(c === human?' · You':''))],
        Object.keys(stats[0]!).map(label => [label,...stats.map(n => n[label]!)]));
    };
    const record = () => {
      const samples = [...(state.campaignRecord ?? []).filter(s => s.turn < turn),{...snap,turn}];
      const first = samples[0]!.turn;
      byId('record-coverage').textContent = samples.length === 1 ? 'Only the final figures are available for this campaign.' :
        'Figures recorded from turn '+first+' through turn '+turn+'. The last reading is the final position.';
      const chart = byId('record-chart');
      chart.replaceChildren(...(samples.length > 1 ? [drawHistory(samples,nations,this.metric)] : []));
      byId('record-legend').replaceChildren(...(samples.length > 1 ? nations.map((c,i) => {
        const label = el('span',nameOf(c)), swatch = el('i'); swatch.style.backgroundColor=ink[i%ink.length]!; label.prepend(swatch); return label;
      }) : []));
      table('record-table',['Turn',...nations.map(nameOf)],samples.slice().reverse().map(s => [s.turn,...nations.map(c => s.nations[c.id]?.[this.metric] ?? '—')]));
    };
    const showPage = (page:string) => {
      this.page = page;
      for (const b of byId('report-nav').querySelectorAll<HTMLButtonElement>('button')) {
        b.setAttribute('aria-pressed',String(b.dataset.page === page)); byId('report-'+b.dataset.page).hidden = b.dataset.page !== page;
      }
      if (page === 'nations') {
        options('nation-metrics',scenario ? categories.filter(c=>c !== 'Victory paths') : categories,this.category,k => k,k => {this.category=k; comparisons();}); comparisons();
      } else if (page === 'record') {
        options('record-metrics',Object.keys(metrics) as (keyof NationSample)[],this.metric,k => metrics[k],k => {this.metric=k; record();}); record();
      }
    };
    for (const b of byId('report-nav').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => {
      showPage(b.dataset.page!); byId('report-scroll').scrollTop = 0;
    };
    showPage(this.page);
  }
}
