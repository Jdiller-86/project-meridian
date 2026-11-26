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
const sizes = { Quick: [32, 22], Standard: [44, 28], Large: [56, 36] } as const;
const rollSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

export class NewGameModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#campaign-setup')!;
  private readonly player = this.dialog.querySelector<HTMLSelectElement>('[name=player]')!;
  constructor(start: (settings: CampaignSettings) => void) {
    const form = this.dialog.querySelector('form')!;
    const seed = form.querySelector<HTMLInputElement>('[name=seed]')!;
    for (const civ of CIV_LIST) this.player.add(new Option(civ.name, civ.id));
    const selectSize = form.querySelector<HTMLSelectElement>('[name=size]')!;
    for (const [name, [w, h]] of Object.entries(sizes))
      selectSize.add(new Option(name + ' · ' + w + ' × ' + h, name));
    selectSize.value = 'Standard';
    this.player.onchange = () => this.preview();
    this.dialog.querySelector<HTMLButtonElement>('[data-roll]')!.onclick = () => {
      seed.value = String(rollSeed());
      seed.focus();
    };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const data = new FormData(form);
      const [width, height] = sizes[selectSize.value as keyof typeof sizes];
      this.dialog.close();
      start({
        player: this.player.value,
        width,
        height,
        opponents: Number(data.get('opponents')),
        difficulty: data.get('difficulty') as Difficulty,
        seed: seed.value === '' ? rollSeed() : seed.valueAsNumber,
      });
    };
  }
  open(currentPlayer: string) {
    this.player.value = currentPlayer;
    this.preview();
    this.dialog.showModal();
  }
  private preview() {
    const civ = CIVS_BY_ID[this.player.value]!;
    const badge = this.dialog.querySelector<HTMLElement>('.civ-banner')!;
    badge.style.backgroundColor = civ.color;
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
