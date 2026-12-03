import {
  councilBriefing,
  type AdvisorDestination,
  type AdvisorOffice,
  type GameState,
  type PlayerCommand,
  type SimEvent,
} from '@meridian/sim-core';

import { BUILDINGS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { victoryAdvice, type VictoryRecommendation } from './victoryAdvice.js';
import { paths, type Path } from './victoryPaths.js';
import type { HistoryEntry } from './eventHistory.js';
import './councilVictory.css';
import { eras } from './codexEntries.js';

export const offices = {
  military: 'Military',
  science: 'Science',
  trade: 'Trade',
  foreign: 'Foreign',
  attitude: 'Attitude',
} satisfies Record<AdvisorOffice, string>;
const seats = Object.keys(offices) as AdvisorOffice[];
export const portrait = (office: AdvisorOffice) => '/assets/advisors/' + office + '.webp';

type CounselAction = NonNullable<VictoryRecommendation['action']>;

export class AdvisorCouncil {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#advisor-council')!;
  private office: AdvisorOffice = 'military';
  private readonly counsel = document.querySelector<HTMLDetailsElement>('#council-victory')!;
  private readonly alternative = document.querySelector<HTMLDetailsElement>('#counsel-alternative')!;

  private readonly entry = document.getElementById('btn-advisors')!;
  private readonly entryTip = this.entry.dataset.tip!;
  private readonly report = document.getElementById('btn-history')!;
  private readonly mark = document.getElementById('advisor-news-mark')!;
  private readonly news = document.getElementById('council-news')!;
  private readonly compact = matchMedia('(max-width: 1129px)');
  private readonly receipts = new Map<string,string>();

  constructor(
    private readonly issue: (command: PlayerCommand) => SimEvent[] | undefined,
    private readonly state: () => GameState,
    private readonly visit: (destination: AdvisorDestination) => void,
    private readonly showPlan: (path: Path, source: HTMLButtonElement) => void,
    private readonly review: (action: CounselAction) => void,
    private readonly history: () => HistoryEntry[],
    private readonly campaignKey: () => string,
  ) {
    const nav = this.dialog.querySelector('nav')!;
    for (const office of seats) {
      const button = document.createElement('button');
      const image = document.createElement('img');
      image.src = portrait(office);
      image.alt = '';
      button.dataset.office = office;
      button.append(image, offices[office]);
      button.onclick = () => {
        this.office = office;
        this.refresh();
      };
      nav.append(button);
    }
    const next = this.dialog.querySelector<HTMLButtonElement>('#advice-next')!;
    next.onclick = () => {
      const upcoming = seats[seats.indexOf(this.office) + 1];
      if (!upcoming) {
        this.dialog.close();
        return;
      }
      this.office = upcoming;
      this.refresh();
    };
    this.entry.onclick = () => this.open();
    this.compact.addEventListener('change', () => this.updateNews());
    this.report.addEventListener('click', () => this.updateNews(true));
    this.counsel.ontoggle = () => { if (this.dialog.open && this.counsel.open) this.updateNews(true); };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    this.dialog.onclick = (e) => {
      if (e.target === this.dialog) this.dialog.close();
    };
  }

  open(showCounsel = false) {
    this.office = 'military';
    this.counsel.open = false;
    this.alternative.open = false;
    this.dialog.showModal();
    this.refresh();
    if (showCounsel || !this.mark.hidden) {
      this.updateNews(true);
      if (!this.counsel.hidden) {
        this.counsel.open = true;
        this.counsel.querySelector('summary')!.focus();
        return;
      }
      if (!this.news.hidden) { this.news.focus(); return; }
    }
    this.dialog.querySelector<HTMLButtonElement>('#council-offices [aria-pressed=true]')!.focus();
  }

  updateNews(read = this.dialog.open && this.counsel.open) {
    const state = this.state();
    const seat = state.civs.find(c => c.isHuman)!.id;
    let event: HistoryEntry | undefined;
    if (!state.scenarioId && !state.winner) {
      const records = this.history();
      for (let index = records.length - 1; index >= 0; index--) {
        const row = records[index]!;
        if (row.turn < state.turn - 1) break;
        if (row.turn <= state.turn && row.victoryPath && row.civIds?.includes(seat)) {
          event = row;
          break;
        }
      }
    }
    const message = event ? (event.victoryStage ? 'Victory goal reached · ' + event.body : event.title) : '';
    const key = 'meridian.council-read.' + this.campaignKey() + '.' + seat;
    const signature = event && JSON.stringify([event.turn,event.victoryPath,event.title,event.body]);
    if (signature && !this.receipts.has(key)) {
      let previous = '';
      try { previous = localStorage.getItem(key) ?? ''; } catch { /* In-memory play. */ }
      this.receipts.set(key,previous);
    }
    if (read && signature && this.receipts.get(key) !== signature) {
      this.receipts.set(key,signature);
      try { localStorage.setItem(key,signature); } catch { /* Acknowledged for this session. */ }
    }
    this.news.hidden = !event;
    if (this.news.textContent !== message) this.news.textContent = message;
    const summary = this.counsel.querySelector('summary')!;
    if (event) summary.setAttribute('aria-describedby',this.news.id);
    else summary.removeAttribute('aria-describedby');
    this.mark.hidden = !signature || signature === this.receipts.get(key);
    const target = this.compact.matches ? this.report : this.entry;
    if (this.mark.parentElement !== target) target.append(this.mark);
    for (const button of [this.entry,this.report]) {
      if (button === target && !this.mark.hidden) {
        button.setAttribute('aria-description',message);
        button.dataset.tip = message;
      } else {
        button.removeAttribute('aria-description');
        if (button === this.entry) button.dataset.tip = this.entryTip;
        else delete button.dataset.tip;
      }
    }
  }

  private renderCounsel(state: GameState) {
    const advice = victoryAdvice(state);
    this.counsel.hidden = !advice;
    if (!advice) return;
    const {primary, alternative} = advice;
    const name = paths[primary.path].name;
    document.getElementById('counsel-favored')!.textContent = name;
    document.getElementById('counsel-reason')!.textContent = primary.reason;
    document.getElementById('counsel-next')!.textContent = primary.nextStep;
    const tradeoff = document.getElementById('counsel-tradeoff')!;
    tradeoff.textContent = primary.tradeoff ?? '';
    tradeoff.hidden = !primary.tradeoff;
    const plan = document.querySelector<HTMLButtonElement>('#counsel-plan')!;
    plan.textContent = 'View ' + name + ' plan';
    plan.onclick = () => this.showPlan(primary.path,plan);
    this.reviewButton(document.querySelector<HTMLButtonElement>('#counsel-review')!,primary.action,state);
    this.alternative.hidden = !alternative;
    if (alternative) {
      const other = paths[alternative.path].name;
      this.alternative.querySelector('summary')!.textContent = 'Consider ' + other + ' instead';
      this.alternative.querySelector('p')!.textContent = [alternative.reason,alternative.nextStep,alternative.tradeoff].filter(Boolean).join(' ');
      this.reviewButton(this.alternative.querySelector<HTMLButtonElement>('#counsel-alternative-map')!,
        alternative.action?.kind === 'map' ? alternative.action : undefined,state);
      const link = this.alternative.querySelector<HTMLButtonElement>('.counsel-link')!;
      link.textContent = 'View ' + other + ' plan';
      link.onclick = () => this.showPlan(alternative.path,link);
    }
  }

  private reviewButton(button: HTMLButtonElement, action: CounselAction | undefined, state: GameState) {
    button.hidden = !action;
    if (!action) {
      button.textContent = '';
      button.onclick = null;
      return;
    }
    if (action.kind === 'map') {
      button.removeAttribute('aria-haspopup');
      button.setAttribute('aria-controls','app');
      button.textContent = 'Show ' + state.cities[action.cityId]!.name + ' on map';
      button.onclick = () => { this.dialog.close(); this.review(action); };
    } else {
      if (action.kind === 'research') button.removeAttribute('aria-haspopup');
      else button.setAttribute('aria-haspopup','dialog');
      button.setAttribute('aria-controls',action.kind === 'research' ? 'map-orders' : 'city-modal');
      button.textContent = action.kind === 'research' ? 'Review ' + TECHS_BY_ID[action.techId]!.name + ' research' :
        'Review ' + (BUILDINGS_BY_ID[action.itemId] ?? UNITS_BY_ID[action.itemId])!.name + ' in ' + state.cities[action.cityId]!.name;
      button.onclick = () => {
        if (action.kind === 'research') this.dialog.close();
        this.review(action);
      };
    }
  }

  refresh() {
    this.updateNews();
    if (!this.dialog.open) return;
    const receipt = this.dialog.querySelector<HTMLElement>('#advice-receipt')!;
    receipt.textContent = '';
    const state = this.state();
    this.renderCounsel(state);
    const advice = councilBriefing(state)[this.office];
    this.dialog.querySelector('#council-turn')!.textContent =
      eras[state.civs.find((c) => c.isHuman)!.era - 1] + ' · Turn ' + state.turn;
    for (const button of this.dialog.querySelectorAll<HTMLButtonElement>('[data-office]'))
      button.setAttribute('aria-pressed', String(button.dataset.office === this.office));
    const next = this.dialog.querySelector<HTMLButtonElement>('#advice-next')!;
    next.textContent = this.office === 'attitude' ? 'Adjourn' : 'Next speaker';
    next.classList.toggle('hud-btn-primary', !advice.order);
    const reply = this.dialog.querySelector<HTMLElement>('#advice-reply')!;
    reply.hidden = !advice.reply;
    reply.textContent = advice.reply
      ? offices[advice.reply.office] + ' — ' + advice.reply.message
      : '';
    this.dialog.querySelector('#advice-heading')!.textContent = advice.heading;
    this.dialog.querySelector('#advice-message')!.textContent = advice.message;
    const orderButton = this.dialog.querySelector<HTMLButtonElement>('#advice-order')!;
    const order = advice.order;
    orderButton.hidden = !order;
    orderButton.textContent = order?.label ?? '';
    orderButton.onclick = order
      ? (event) => {
          if (event.detail > 1) return; // A double-click must not accept the next recommendation.
          const events = this.issue(order.command);
          const rejection = events?.find((e) => e.type === 'COMMAND_REJECTED');
          receipt.textContent =
            rejection?.reason ??
            (events?.length ? 'Order issued · ' + order.label : 'No order issued.');
          next.focus();
        }
      : null;
    const button = this.dialog.querySelector<HTMLButtonElement>('#advice-action')!;
    const action = advice.action;
    button.hidden = !action;
    button.textContent = action?.label ?? '';
    button.onclick = action
      ? () => {
          this.dialog.close();
          this.visit(action.destination);
        }
      : null;
  }
}
