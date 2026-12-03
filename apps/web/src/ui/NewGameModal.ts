import { CartographyDropdown } from './CartographyDropdown.js';
import { CAMPAIGN_MAP_SIZES, CIV_LIST, CIVS_BY_ID, DIFFICULTIES } from '@meridian/content';
import { DEFAULT_STARTING_FORCES, type CampaignOptions, type Difficulty, type StartingForces, type WorldType } from '@meridian/sim-core';
import { eraBonus, eras } from './codexEntries.js';

export interface CampaignSettings extends CampaignOptions {
  player: string;
  width: number;
  height: number;
  opponents: number;
  difficulty: Difficulty;
  seed: number;
  guided: boolean;
}
const worlds: Record<WorldType, string> = {
  Continents: 'Two large continents separated by open ocean.',
  Pangaea: 'One great landmass shared by all civilizations.',
  Archipelago: 'Six main islands, with sea crossings between them.',
  Frontier: 'Broad stretches of land grow around the starting regions.',
};
const openings: Record<StartingForces, string> = {
  Escorted: 'Found your capital with the settler. Your warrior can explore or guard it from the first turn.',
  Settler: 'Begin with one settler. Choose where to found your capital.',
  Established: 'Begin with a capital, three warriors, and a settler.',
};
const rollSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;
const leaderPortrait = (id: string) => '/assets/diplomacy/' + id + '.webp';

export class NewGameModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#campaign-setup')!;
  private readonly player = this.dialog.querySelector<CartographyDropdown>('#setup-player')!;
  private start?: (settings: CampaignSettings) => void;
  constructor() {
    const form = this.dialog.querySelector('form')!;
    const chart = form.querySelector<HTMLElement>('.setup-chart')!;
    const narrow = matchMedia('(max-width: 600px)');
    const placeWorldPreview = () => {
      if (narrow.matches) form.querySelector('.setup-pair')!.after(chart);
      else form.querySelector('.setup-reference')!.append(chart);
    };
    placeWorldPreview();
    narrow.addEventListener('change', placeWorldPreview);
    const seed = form.querySelector<HTMLInputElement>('[name=seed]')!;
    this.player.configure(
      'Civilization',
      [['', 'Choose a civilization'], ...CIV_LIST.map((civ) => [civ.id, civ.name, leaderPortrait(civ.id)] as const)],
    );
    const size = form.querySelector<CartographyDropdown>('#setup-size')!.configure(
      'Map size',
      Object.entries(CAMPAIGN_MAP_SIZES).map(([name, side]) => [name, name + ' · ' + side + ' × ' + side]),
      'Standard',
    );
    const world = form.querySelector<CartographyDropdown>('#setup-world')!.configure(
      'World type', Object.keys(worlds).map(name => [name, name]), 'Continents',
    );
    const forces = form.querySelector<CartographyDropdown>('#setup-forces')!.configure(
      'Starting forces', [['Escorted', 'Settler and warrior'], ['Settler', 'Lone settler'], ['Established', 'Established capital']],
      DEFAULT_STARTING_FORCES,
    );
    const opponents = form.querySelector<CartographyDropdown>('#setup-opponents')!.configure(
      'AI opponents',
      ['1', '2', '3', '4', '5'].map((n) => [n, n]),
      '5',
    );
    const difficulty = form.querySelector<CartographyDropdown>('#setup-difficulty')!.configure(
      'Difficulty',
      Object.keys(DIFFICULTIES).map((d) => [d, d]),
      'Prince',
    );
    difficulty.trigger.setAttribute('aria-describedby', 'difficulty-help');
    world.trigger.setAttribute('aria-describedby', 'world-help');
    forces.trigger.setAttribute('aria-describedby', 'forces-help');
    const describe = () => {
      const level = DIFFICULTIES[difficulty.value as Difficulty];
      const opening = level.cityYield ? ', +' + level.cityYield + ' science and production per city' : '';
      form.querySelector('#difficulty-help')!.textContent = level.beneficiary !== 'none'
        ? (level.beneficiary === 'player' ? 'You receive ' : 'Each rival receives ') +
          level.startingGold + ' extra starting gold' + opening + ', +' + level.yieldPercent +
          '% city production, science and gold, and +' + level.strengthPercent + '% unit strength.'
        : 'You and your rivals start on equal terms.';
      form.querySelector('#forces-help')!.textContent = openings[forces.value as StartingForces];
      form.querySelector('#world-help')!.textContent = worlds[world.value as WorldType];
      form.querySelector<HTMLImageElement>('.world-plate')!.src = '/assets/worlds/' + world.value.toLowerCase() + '.webp';
    };
    difficulty.onchange = world.onchange = forces.onchange = describe;
    describe();
    this.player.onchange = () => this.preview();
    this.dialog.querySelector<HTMLButtonElement>('[data-roll]')!.onclick = () => {
      seed.value = String(rollSeed());
      seed.dispatchEvent(new Event('input', {bubbles:true}));
      seed.focus();
    };
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    for (const label of this.dialog.querySelectorAll<HTMLElement>('.setup-label[data-dropdown]')) {
      label.onclick = () => this.dialog.querySelector<CartographyDropdown>('#' + label.dataset.dropdown)?.trigger.click();
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      if (!this.player.value) { this.player.trigger.focus(); return; }
      const side = CAMPAIGN_MAP_SIZES[size.value as keyof typeof CAMPAIGN_MAP_SIZES];
      this.dialog.close();
      this.start?.({
        guided: form.querySelector<HTMLInputElement>('#setup-tutorial')!.checked,
        player: this.player.value, width: side, height: side, opponents: Number(opponents.value),
        startingForces: forces.value as StartingForces, worldType: world.value as WorldType,
        difficulty: difficulty.value as Difficulty, seed: seed.value === '' ? rollSeed() : seed.valueAsNumber,
      });
    };
  }
  open(start: (settings: CampaignSettings) => void, defaultGuided = false) {
    this.start = start;
    this.player.value = '';
    this.dialog.querySelector<HTMLInputElement>('#setup-tutorial')!.checked = defaultGuided;
    this.preview();
    this.dialog.showModal();
    this.player.trigger.focus();
  }
  private preview() {
    const civ = CIVS_BY_ID[this.player.value];
    this.dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled = !civ;
    const hint = this.dialog.querySelector<HTMLElement>('#setup-hint');
    if (hint) hint.textContent = civ ? '' : 'Choose a civilization to start.';
    this.dialog.querySelector<HTMLElement>('.setup-preview')!.hidden = !civ;
    if (!civ) return;
    this.dialog.querySelector<HTMLImageElement>('.civ-portrait')!.src = leaderPortrait(civ.id);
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
      value.textContent = eraBonus(civ, era);
      list.append(term, value);
    }
  }
}
