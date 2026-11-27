import {
  councilBriefing,
  type AdvisorDestination,
  type AdvisorOffice,
  type GameState,
  type PlayerCommand,
  type SimEvent,
} from '@meridian/sim-core';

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

export class AdvisorCouncil {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#advisor-council')!;
  private office: AdvisorOffice = 'military';

  constructor(
    private readonly issue: (command: PlayerCommand) => SimEvent[] | undefined,
    private readonly state: () => GameState,
    private readonly visit: (destination: AdvisorDestination) => void,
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
    document.getElementById('btn-advisors')!.onclick = () => {
      this.office = 'military';
      this.dialog.showModal();
      this.refresh();
      nav.querySelector<HTMLButtonElement>('[aria-pressed=true]')!.focus();
    };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    this.dialog.onclick = (e) => {
      if (e.target === this.dialog) this.dialog.close();
    };
  }

  refresh() {
    if (!this.dialog.open) return;
    const receipt = this.dialog.querySelector<HTMLElement>('#advice-receipt')!;
    receipt.textContent = '';
    const state = this.state();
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
