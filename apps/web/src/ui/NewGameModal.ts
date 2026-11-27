import { civInk } from './civInk.js';
import { CartographyDropdown } from './CartographyDropdown.js';
import { CIV_LIST, CIVS_BY_ID } from '@meridian/content';
import type { Difficulty } from '@meridian/sim-core';
import { eras } from './codexEntries.js';

export interface CampaignSettings {
  player: string;
  width: number;
  height: number;
  opponents: number;
  difficulty: Difficulty;
  seed: number;
}
const sizes = { Quick: [28, 28], Standard: [36, 36], Large: [44, 44] } as const;
const rollSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

export class NewGameModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#campaign-setup')!;
  private readonly player = this.dialog.querySelector<CartographyDropdown>('#setup-player')!;
  private start?: (settings: CampaignSettings) => void;
  constructor() {
    const form = this.dialog.querySelector('form')!;
    const seed = form.querySelector<HTMLInputElement>('[name=seed]')!;
    this.player.configure(
      'Civilization',
      [['', 'Choose a civilization'], ...CIV_LIST.map((civ) => [civ.id, civ.name] as const)],
    );
    const size = form.querySelector<CartographyDropdown>('#setup-size')!.configure(
      'Map size',
      Object.entries(sizes).map(([name, [w, h]]) => [name, name + ' · ' + w + ' × ' + h]),
      'Standard',
    );
    const opponents = form.querySelector<CartographyDropdown>('#setup-opponents')!.configure(
      'AI opponents',
      ['3', '4', '5'].map((n) => [n, n]),
      '5',
    );
    const difficulty = form.querySelector<CartographyDropdown>('#setup-difficulty')!.configure(
      'Difficulty',
      ['Chieftain', 'Prince', 'Emperor'].map((d) => [d, d]),
      'Prince',
    );
    difficulty.trigger.setAttribute('aria-describedby', 'difficulty-help');
    this.player.onchange = () => this.preview();
    this.dialog.querySelector<HTMLButtonElement>('[data-roll]')!.onclick = () => {
      seed.value = String(rollSeed());
      seed.dispatchEvent(new Event('input', {bubbles:true}));
      seed.focus();
    };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      if (!this.player.value) { this.player.trigger.focus(); return; }
      const [width, height] = sizes[size.value as keyof typeof sizes];
      this.dialog.close();
      this.start?.({
        player: this.player.value,
        width,
        height,
        opponents: Number(opponents.value),
        difficulty: difficulty.value as Difficulty,
        seed: seed.value === '' ? rollSeed() : seed.valueAsNumber,
      });
    };
  }
  open(start: (settings: CampaignSettings) => void) {
    this.start = start;
    this.player.value = '';
    this.preview();
    this.dialog.showModal();
    this.player.trigger.focus();
  }
  private preview() {
    const civ = CIVS_BY_ID[this.player.value];
    this.dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled = !civ;
    this.dialog.querySelector<HTMLElement>('.setup-preview')!.hidden = !civ;
    if (!civ) return;
    const badge = this.dialog.querySelector<HTMLElement>('.civ-banner')!;
    badge.style.setProperty('--civ-color', civ.color);
    badge.style.color = civInk(civ.color);
    badge.textContent = civ.name.slice(0, 1);
    this.dialog.querySelector('.civ-name')!.textContent = civ.name;
    this.dialog.querySelector('.civ-leader')!.textContent = civ.leader;
    this.dialog.querySelector('.civ-trait')!.textContent = civ.alwaysOnTrait.name;
    this.dialog.querySelector('.civ-description')!.textContent = civ.alwaysOnTrait.description;
    const list = this.dialog.querySelector('dl')!;
    list.replaceChildren();
    for (const era of eras) {
      const term = document.createElement('dt'),
        value = document.createElement('dd');
      term.textContent = era;
      value.textContent = civ.eraBonuses[era.toLowerCase() as keyof typeof civ.eraBonuses];
      list.append(term, value);
    }
  }
}
