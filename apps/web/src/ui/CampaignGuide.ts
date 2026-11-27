import { getAvailableTechs, isEliminated, type GameState, type SimEvent } from '@meridian/sim-core';
import { foundingSettler, nextReadyUnit } from './unitSelection.js';
import './campaignGuide.css';

const lessons = [
  ['map', 'Read the map', 'Drag to pan and zoom in to see the land. Toggle the grid to trace the squares your units can cross.'],
  ['capital', 'Found your capital', 'Select your settler, inspect the nearby food and production, then choose Found City on the unit card. You can settle on your starting tile.'],
  ['research', 'Choose a discovery', 'Open research. Select a small advisor portrait for advice, then choose an available technology or civic. Your cities contribute science each turn.'],
  ['production', 'Give the workshop an order', 'Open production. Read the advisor portraits beside a project, then choose Queue. You can add more orders and move them up or down.'],
  ['workers', 'Put your citizens to work', 'Open Citizens to compare plots or pin a worker. Each time the city grows, choose a tile to improve and preview its yield before building.'],
  ['holdings', 'Survey your territory', 'Open Holdings. Connected resources support trade and some units. Culture expands your borders, and a falling loyalty score can cost you a city.'],
  ['units', 'Give a field order', 'Select a ready unit. Move shows reachable tiles. Fortify holds position. Before attacking, check the unit’s owner and treaty status.'],
  ['turn', 'End your turn', 'Choose End Turn. Review any outstanding orders, then let the other civilizations act. Your cities will grow, build and research.'],
  ['combat', 'Read the battlefield', 'Consult Combat and defense before committing a unit. Terrain, fortification and garrisons affect the odds. The guide also links to armies and healing.'],
  ['diplomacy', 'Visit the foreign courts', 'Open Diplomacy. After first contact, select a leader to see treaties, trade and war status. A declaration of war will interrupt play.'],
  ['council', 'Hear the High Council', 'Visit the council and select an advisor. Read the proposed order and its effects before deciding whether to issue it.'],
  ['victory', 'Choose a victory path', 'Open Victory to compare domination, technology, economic and cultural progress. Each track shows what your civilization still needs.'],
  ['history', 'Read your campaign record', 'Open Event history to revisit discoveries, wars and city reports. Your campaign continues when you finish the guide.'],
] as const;

const byId = (id: string) => document.getElementById(id)!;
const press = (id: string) => byId(id).click();

export class CampaignGuide {
  private index = -1;
  private collapsed = false;
  private readonly panel = byId('campaign-guide');
  private readonly action = byId('guide-action') as HTMLButtonElement;
  get progress() { return lessons[this.index]?.[0]; }

  constructor(private readonly state: () => GameState, private readonly city: (id: string) => void,
    private readonly selectUnit: (id: string, pos: { x: number; y: number }) => void,
    private readonly openGuide: (key: string) => void, private readonly finished: (message: string) => void) {
    byId('guide-skip').onclick = () => this.next();
    byId('guide-stop').onclick = () => { this.restore(); this.finished('Tutorial ended. Reopen it in Settings.'); };
    byId('guide-hide').onclick = () => { this.collapsed = !this.collapsed; this.render(); };
    byId('settings-guide').hidden = false;
    byId('settings-guide').onclick = () => {
      (byId('settings') as HTMLDialogElement).close();
      this.restore(this.progress ?? 'map');
    };
    const observer = new MutationObserver(() => this.render());
    for (const dialog of document.querySelectorAll('dialog')) observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    for (const id of ['victory-drawer', 'citizens-page', 'holdings-page']) observer.observe(byId(id), { attributes: true, attributeFilter: ['hidden'] });
    observer.observe(byId('hud'), { attributes: true, attributeFilter: ['aria-busy', 'inert'] });
    byId('btn-grid').addEventListener('click', () => { if (this.progress === 'map') this.next(); });
  }

  restore(step?: string) {
    this.index = lessons.findIndex(([key]) => key === step);
    this.collapsed = false;
    this.render();
  }

  observe(events: SimEvent[]) {
    if (!this.progress) return;
    const state = this.state();
    const human = state.civs.find(c => c.isHuman)!;
    if (this.progress === 'units' && events.some(e =>
      (e.type === 'UNIT_MOVED' || e.type === 'UNIT_FORTIFIED' || e.type === 'UNIT_REST_CHANGED') &&
      state.units[e.unitId]?.ownerCivId === human.id)) this.next();
    else if (this.progress === 'turn' && events.some(e => e.type === 'TURN_ENDED' && e.civId === human.id)) this.next();
    else this.render();
  }

  private next() {
    if (this.index < 0) return;
    this.index++;
    if (this.index >= lessons.length) {
      this.restore();
      this.finished('Tutorial complete. Continue your campaign.');
      return;
    }
    this.collapsed = false;
    this.render();
  }

  render() {
    if (!this.progress) { this.panel.hidden = true; return; }
    const state = this.state();
    const human = state.civs.find(c => c.isHuman)!;
    const home = Object.values(state.cities).find(c => c.ownerCivId === human.id);
    if (this.progress && (state.winner || isEliminated(state, human))) this.index = -1;
    // An established start, an earlier choice, or a loaded save may already satisfy a lesson.
    while ((this.progress === 'capital' && home) ||
      (this.progress === 'research' && (human.activeTechId || !getAvailableTechs(state, human.id).length)) ||
      (this.progress === 'production' && home?.productionQueue.length)) this.index++;
    const lesson = lessons[this.index];
    const hud = byId('hud');
    const open = (id: string) => (byId(id) as HTMLDialogElement).open;
    // When several dialogs are stacked, keep the instruction inside the one receiving input.
    const focused = document.activeElement?.closest<HTMLDialogElement>('dialog[open]');
    const dialog = focused ?? [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    const drawer = !byId('victory-drawer').hidden;
    const slot = dialog?.querySelector('header') ?? (drawer ? byId('victory-heading').parentElement : byId('guide-map-slot'));
    const supported = !dialog || ['turn-decisions','city-modal','tech-modal','codex-modal','diplomacy','advisor-council','event-history'].includes(dialog.id);
    if (!lesson || !slot || !supported || hud.inert || hud.hasAttribute('aria-busy')) {
      this.panel.hidden = true;
      return;
    }
    if (slot.nextElementSibling !== this.panel) slot.after(this.panel);
    this.panel.hidden = false;
    this.panel.classList.toggle('on-map', !dialog && !drawer);
    this.panel.classList.toggle('collapsed', this.collapsed);
    const [key, title, instruction] = lesson;
    const set = (id: string, value: string) => { if (byId(id).textContent !== value) byId(id).textContent = value; };
    set('guide-count', 'Field guide · ' + (this.index + 1) + ' of ' + lessons.length);
    set('guide-heading', title);
    set('guide-text', instruction);
    const toggle = byId('guide-hide');
    toggle.textContent = this.collapsed ? '+' : '−';
    toggle.setAttribute('aria-label', this.collapsed ? 'Expand tutorial' : 'Collapse tutorial');
    toggle.setAttribute('aria-expanded', String(!this.collapsed));
    const button = (label: string, act?: () => void) => {
      this.action.hidden = !act;
      this.action.textContent = label;
      this.action.onclick = act ?? null;
    };
    // Use the same controls and command handlers as ordinary play.
    const map = () => {
      if (dialog) dialog.close();
      if (open('turn-decisions')) (byId('turn-decisions') as HTMLDialogElement).close();
      if (drawer) press('victory-close');
    };
    switch (key) {
      case 'map': button('Toggle map grid', () => { map(); press('btn-grid'); }); break;
      case 'capital': {
        const unit = foundingSettler(state);
        button('Select settler', unit ? () => { map(); this.selectUnit(unit.id, unit.pos); } : undefined);
        break;
      }
      case 'research': button('Open research', open('tech-modal') ? undefined : () => { map(); press('btn-tech'); }); break;
      case 'production': button('Open production', home && !open('city-modal') ? () => { map(); this.city(home.id); } : undefined); break;
      case 'workers': case 'holdings': {
        const section = key === 'workers' ? 'citizens' : 'holdings';
        if (open('city-modal') && !byId(section + '-page').hidden) button('Continue', () => {
          if (key === 'holdings') map();
          this.next();
        });
        else button(key === 'workers' ? 'Review citizens' : 'Review holdings', home ? () => {
          if (!open('city-modal')) { map(); this.city(home.id); }
          document.querySelector<HTMLButtonElement>('[data-section=' + section + ']')!.click();
        } : undefined);
        break;
      }
      case 'units': {
        const unit = nextReadyUnit(state, null);
        if (unit) button('Select ready unit', () => { map(); this.selectUnit(unit.id, unit.pos); });
        else if (open('codex-modal')) button('Continue', () => { map(); this.next(); });
        else {
          set('guide-text', 'Your units have no orders to give. Read Movement and exploration in the Codex to prepare for your next unit.');
          button('Read movement guide', () => this.openGuide('movement'));
        }
        break;
      }
      case 'turn': button('Review end turn', open('turn-decisions') ? undefined : () => { map(); press('btn-end-turn'); }); break;
      case 'combat':
        if (open('codex-modal')) button('Continue', () => { map(); this.next(); });
        else button('Read combat guide', () => { map(); this.openGuide('combat'); });
        break;
      case 'council': case 'diplomacy': case 'victory': case 'history': {
        const visiting = key === 'victory' ? drawer && !dialog : open({ history: 'event-history', council: 'advisor-council', diplomacy: 'diplomacy' }[key]);
        if (visiting) button(key === 'history' ? 'Finish tutorial' : 'Continue', () => { map(); this.next(); });
        else button({ council: 'Open council', diplomacy: 'Open diplomacy', victory: 'Open victory', history: 'Open history' }[key],
          () => { map(); press('btn-' + (key === 'council' ? 'advisors' : key)); });
        break;
      }
    }
  }
}
