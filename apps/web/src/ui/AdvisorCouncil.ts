import {
  councilBriefing,
  type AdvisorDestination,
  type AdvisorOffice,
  type GameState,
} from '@meridian/sim-core';

import { eras } from './codexEntries.js';

const offices = {
  military: 'Military',
  science: 'Science',
  trade: 'Trade',
  foreign: 'Foreign',
  attitude: 'Attitude',
} satisfies Record<AdvisorOffice, string>;
const seats = Object.keys(offices) as AdvisorOffice[];
const portrait = (office: AdvisorOffice) => '/assets/advisors/' + office + '.webp';

export class AdvisorCouncil {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#advisor-council')!;
  private office: AdvisorOffice = 'military';
  private speech?: SpeechSynthesisUtterance;

  constructor(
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
    const listen = this.dialog.querySelector<HTMLButtonElement>('#advice-listen')!;
    if ('speechSynthesis' in window) {
      const checkVoices = () => {
        listen.hidden = !speechSynthesis.getVoices().length;
      };
      checkVoices();
      speechSynthesis.addEventListener('voiceschanged', checkVoices);
      listen.onclick = () => {
        if (this.speech) {
          this.stopSpeaking();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(
          this.dialog.querySelector('#advice-message')!.textContent ?? '',
        );
        utterance.lang = 'en';
        this.speech = utterance;
        listen.textContent = 'Stop reading';
        utterance.onend = utterance.onerror = () => {
          if (this.speech === utterance) {
            this.speech = undefined;
            listen.textContent = 'Listen';
          }
        };
        speechSynthesis.speak(utterance);
      };
    }
    this.dialog.addEventListener('close', () => this.stopSpeaking());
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

  private stopSpeaking() {
    if (!this.speech) return;
    this.speech = undefined;
    speechSynthesis.cancel();
    this.dialog.querySelector('#advice-listen')!.textContent = 'Listen';
  }

  refresh() {
    if (!this.dialog.open) return;
    this.stopSpeaking();
    const state = this.state();
    const advice = councilBriefing(state)[this.office];
    this.dialog.querySelector('#council-turn')!.textContent =
      eras[state.civs.find((c) => c.isHuman)!.era - 1] + ' · Turn ' + state.turn;
    for (const button of this.dialog.querySelectorAll<HTMLButtonElement>('[data-office]'))
      button.setAttribute('aria-pressed', String(button.dataset.office === this.office));
    this.dialog.querySelector('#advice-next')!.textContent =
      this.office === 'attitude' ? 'Adjourn' : 'Next speaker';
    const reply = this.dialog.querySelector<HTMLElement>('#advice-reply')!;
    reply.hidden = !advice.reply;
    reply.textContent = advice.reply
      ? offices[advice.reply.office] + ' — ' + advice.reply.message
      : '';
    this.dialog.querySelector('#advice-heading')!.textContent = advice.heading;
    this.dialog.querySelector('#advice-message')!.textContent = advice.message;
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
