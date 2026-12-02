import { GOVERNMENTS, GOVERNMENTS_BY_ID, TECH_LIST, TECHS_BY_ID } from '@meridian/content';
import {
  computeEmpireIncome,
  getAvailableTechs,
  researchCost,
  researchRecommendations,
  type GameState,
} from '@meridian/sim-core';
import { governmentRow } from './governmentChoice.js';
import { art, eras, governmentBenefit, techKey, unlocks } from './codexEntries.js';
import { codexLink } from './codexLinks.js';
import { turnsToFinish } from './cityPlanning.js';

import { advisorSeal } from './advisorSeal.js';

const gapX = 40,
  gapY = 10,
  top = 58,
  margin = 12;
const depth = new Map<string, number>();
function column(id: string): number {
  const cached = depth.get(id);
  if (cached !== undefined) return cached;
  const tech = TECHS_BY_ID[id]!;
  const previous = TECH_LIST.filter((t) => t.era === tech.era - 1);
  const value =
    Math.max(-1, ...previous.map((t) => column(t.id)), ...tech.prerequisites.map(column)) + 1;
  depth.set(id, value);
  return value;
}

const ancestorsMap = new Map<string, Set<string>>();
function ancestors(id: string): Set<string> {
  const cached = ancestorsMap.get(id);
  if (cached) return cached;
  const set = new Set<string>();
  for (const pre of TECHS_BY_ID[id]?.prerequisites ?? []) {
    set.add(pre);
    for (const a of ancestors(pre)) set.add(a);
  }
  ancestorsMap.set(id, set);
  return set;
}
const dependentsMap = new Map<string, Set<string>>();
for (const tech of TECH_LIST) {
  for (const pre of tech.prerequisites) {
    if (!dependentsMap.has(pre)) dependentsMap.set(pre, new Set());
    dependentsMap.get(pre)!.add(tech.id);
  }
}

export class TechTreeModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#tech-modal')!;
  private readonly board = this.dialog.querySelector<HTMLElement>('.tree-board')!;
  private readonly scroll = this.dialog.querySelector<HTMLElement>('.tree-scroll')!;
  private readonly nav = this.dialog.querySelector<HTMLElement>('.era-nav')!;
  private eraStarts: { era: number; x: number; btn: HTMLButtonElement }[] = [];
  private filterAvailable = false;
  constructor(
    private readonly select: (civId: string, techId: string) => boolean,
    private readonly adopt: (civId: string, governmentId: string) => void,
  ) {
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    this.scroll.addEventListener('scroll', () => this.syncActiveEra(), { passive: true });
    this.scroll.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const canPanX = this.scroll.scrollWidth > this.scroll.clientWidth + 2;
      const canPanY = this.scroll.scrollHeight > this.scroll.clientHeight + 4;
      if (canPanX && (e.shiftKey || !canPanY)) {
        e.preventDefault();
        this.scroll.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null;
    this.scroll.addEventListener('pointerdown', (e) => {
      if (this.filterAvailable || e.button !== 0 || (e.target as HTMLElement).closest('button, a, summary, input')) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.scroll.scrollLeft, top: this.scroll.scrollTop, moved: false };
    });
    this.scroll.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        this.scroll.classList.add('is-panning');
        this.scroll.setPointerCapture(e.pointerId);
      }
      if (drag.moved) {
        this.scroll.scrollLeft = drag.left - dx;
        this.scroll.scrollTop = drag.top - dy;
      }
    });
    const endDrag = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved && this.scroll.hasPointerCapture(e.pointerId)) this.scroll.releasePointerCapture(e.pointerId);
      drag = null;
      this.scroll.classList.remove('is-panning');
    };
    this.scroll.addEventListener('pointerup', endDrag);
    this.scroll.addEventListener('pointercancel', endDrag);
    this.board.addEventListener('pointerover', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.tech-card')?.dataset.tech ?? null;
      this.setPathFocus(id);
    });
    this.board.addEventListener('pointerleave', () => this.setPathFocus(null));
    this.board.addEventListener('focusin', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.tech-card')?.dataset.tech ?? null;
      this.setPathFocus(id);
    });
    this.board.addEventListener('focusout', (e) => {
      if (!this.board.contains(e.relatedTarget as Node | null)) this.setPathFocus(null);
    });
  }
  private renderedState?: GameState;

  private prompted = false;

  private syncActiveEra() {
    if (!this.eraStarts.length) return;
    const probe = this.scroll.scrollLeft + Math.min(180, this.scroll.clientWidth * 0.25);
    let active = this.eraStarts[0]!;
    for (const entry of this.eraStarts) {
      if (entry.x <= probe) active = entry;
    }
    for (const entry of this.eraStarts) {
      entry.btn.setAttribute('aria-pressed', String(!this.filterAvailable && entry === active));
    }
  }

  private showAvailable(enabled: boolean) {
    this.filterAvailable = enabled;
    this.board.classList.toggle('filter-available', enabled);
    if (enabled) this.board.classList.remove('has-focus');
    this.nav.querySelector('.available-toggle')?.setAttribute('aria-pressed', String(enabled));
    this.scroll.setAttribute('aria-label', enabled ? 'Available research choices' : 'Technology tree by prerequisite depth');
    this.syncActiveEra();
  }

  private panTo(left: number, top: number) {
    this.scroll.scrollTo({ left: Math.max(0, left), top: Math.max(0, top),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  private setPathFocus(techId: string | null) {
    if (this.filterAvailable) return;
    this.board.classList.toggle('has-focus', Boolean(techId));
    const prereqs = techId ? ancestors(techId) : null;
    const unlocksSet = techId ? dependentsMap.get(techId) ?? null : null;
    for (const card of this.board.querySelectorAll<HTMLElement>('.tech-card')) {
      const id = card.dataset.tech!;
      card.classList.toggle('path-target', id === techId);
      card.classList.toggle('path-prereq', Boolean(prereqs?.has(id)));
      card.classList.toggle('path-unlock', Boolean(unlocksSet?.has(id)));
    }
    for (const path of this.board.querySelectorAll<SVGPathElement>('svg path')) {
      const from = path.dataset.from!, to = path.dataset.to!;
      const inChain = Boolean(
        techId && (
          (to === techId && prereqs?.has(from)) ||
          (prereqs?.has(to) && prereqs?.has(from)) ||
          (from === techId && unlocksSet?.has(to))
        ),
      );
      path.classList.toggle('path-edge', inChain);
    }
  }

  open(state: GameState, prompted = false) {
    this.prompted = prompted;
    this.filterAvailable = prompted;
    this.renderedState = undefined;
    this.dialog.querySelector<HTMLDetailsElement>('#tree-government')!.open = false;
    this.dialog.showModal();
    this.render(state);
    const civ = state.civs.find((c) => c.isHuman)!;
    const target =
      (prompted ? this.board.querySelector<HTMLElement>('.tech-card.available') : null) ??
      this.board.querySelector<HTMLElement>('.tech-card.active') ??
      this.board.querySelector<HTMLElement>('[data-era="' + civ.era + '"]');
    if (target)
      this.scroll.scrollTo({
        left: Math.max(0, target.offsetLeft - margin),
        top: Math.max(0, target.offsetTop - top),
      });
    this.syncActiveEra();
  }
  review(state: GameState, techId: string) {
    this.open(state,true);
    const card = this.board.querySelector<HTMLElement>('[data-tech="' + CSS.escape(techId) + '"]');
    const target = card?.querySelector<HTMLElement>('.tech-choice') ?? card?.querySelector<HTMLElement>('.tech-face');
    target?.focus();
  }

  render(state: GameState) {
    if (!this.dialog.open || state === this.renderedState) return;
    this.renderedState = state;
    const touch = matchMedia('(any-pointer: coarse)').matches;
    const width = Math.min(touch ? 284 : 268, this.scroll.clientWidth - 2 * margin);
    // Narrow columns need another touch-sized row for discoveries with several unlocks.
    const height = touch ? (width < 268 ? 284 : 236) : 194;
    const civ = state.civs.find((c) => c.isHuman)!;
    const available = new Set(getAvailableTechs(state, civ.id).map((t) => t.id));
    const recommendations = researchRecommendations(state, civ.id);
    const summary = this.dialog.querySelector<HTMLElement>('#tree-government summary')!;
    const current = civ.governmentId && GOVERNMENTS_BY_ID[civ.governmentId];
    summary.textContent = 'Government · ' + (current ? current.name + ' · ' + governmentBenefit(current) :
      GOVERNMENTS.some(g => civ.unlockedTechs.includes(g.civic)) ? 'Choose a government' : 'Local rule');
    const tiers = TECH_LIST.filter(t => t.governments);
    const known = tiers.filter(t => civ.unlockedTechs.includes(t.id)).reverse();
    const locked = tiers.filter(t => !civ.unlockedTechs.includes(t.id));
    this.dialog.querySelector('.government-list')!.replaceChildren(...[...known, ...locked].map(tech => {
      const section = document.createElement('section'), heading = document.createElement('h3');
      heading.textContent = eras[tech.era - 1] + ' · ' + tech.name;
      section.append(heading);
      if (!civ.unlockedTechs.includes(tech.id)) {
        section.append(codexLink(techKey(tech.id), 'Research ' + tech.name + ' to unlock three governments'));
        return section;
      }
      for (const g of tech.governments!) section.append(governmentRow(g, civ.governmentId, id => {
        this.adopt(civ.id, id);
        summary.focus();
      }));
      return section;
    }));
    this.dialog.querySelector('#tree-title')!.textContent = this.prompted ? 'Choose research' : 'Technology Tree';
    const { science: scienceGain } = computeEmpireIncome(state, civ);
    const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>('[data-tech]')
      ?.dataset.tech;
    const left = this.scroll.scrollLeft;
    this.board.replaceChildren();
    this.nav.replaceChildren();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    this.board.append(svg);
    const positions = new Map<string, { x: number; y: number }>();
    const columns = new Map<number, string[]>();
    for (const tech of TECH_LIST) {
      const d = column(tech.id);
      if (!columns.has(d)) columns.set(d, []);
      columns.get(d)!.push(tech.id);
    }
    const rows = Math.max(...[...columns.values()].map((ids) => ids.length));
    const sizeX = (Math.max(...columns.keys()) + 1) * (width + gapX) - gapX + 2 * margin;
    const sizeY = top + rows * (height + gapY) - gapY + margin;
    this.board.style.setProperty('--tree-width', sizeX + 'px');
    this.board.style.setProperty('--tree-height', sizeY + 'px');
    this.board.style.setProperty('--card-width', width + 'px');
    this.board.style.setProperty('--card-height', height + 'px');
    svg.setAttribute('width', String(sizeX));
    svg.setAttribute('height', String(sizeY));
    for (const [d, ids] of [...columns].sort(([a], [b]) => a - b)) {
      const parentY = (id: string) => {
        const parents = TECHS_BY_ID[id]!.prerequisites;
        return parents.reduce((v, k) => v + positions.get(k)!.y, 0) / Math.max(1, parents.length);
      };
      ids.sort((a, b) => parentY(a) - parentY(b));
      ids.forEach((id, i) =>
        positions.set(id, {
          x: margin + d * (width + gapX),
          y: top + i * (height + gapY),
        }),
      );
    }
    this.eraStarts = [];
    for (const [i, name] of eras.entries()) {
      const techs = TECH_LIST.filter((t) => t.era === i + 1);
      if (!techs.length) continue;
      const done = techs.filter((t) => civ.unlockedTechs.includes(t.id)).length;
      const xs = techs.map((t) => positions.get(t.id)!.x),
        start = Math.min(...xs);
      const header = document.createElement('h3');
      header.dataset.era = String(i + 1);
      header.className = 'era-heading';
      const image = document.createElement('img');
      image.src = art('eras', 'era_' + name.toLowerCase());
      image.alt = '';
      header.append(image, name + ' Era');
      header.style.left = start + 'px';
      header.style.width = Math.max(...xs) - start + width + 'px';
      this.board.append(header);
      const jump = document.createElement('button');
      jump.type = 'button';
      const count = document.createElement('small');
      count.textContent = `${done}/${techs.length}`;
      jump.className = 'era-jump';
      jump.append(name + ' ', count);
      jump.onclick = () => {
        this.showAvailable(false);
        this.panTo(start - margin, 0);
      };
      this.nav.append(jump);
      this.eraStarts.push({ era: i + 1, x: start, btn: jump });
    }
    const divider = document.createElement('span');
    divider.className = 'era-divider';
    divider.setAttribute('aria-hidden', 'true');
    this.nav.append(divider);
    if (available.size > 0) {
      const availBtn = document.createElement('button');
      availBtn.type = 'button';
      availBtn.className = 'available-toggle';
      const badge = document.createElement('small');
      badge.textContent = String(available.size);
      availBtn.append('Available ', badge);
      availBtn.onclick = () => {
        this.showAvailable(!this.filterAvailable);
        const target = this.filterAvailable ? null : this.board.querySelector<HTMLElement>('.tech-card.active, .tech-card.available');
        this.scroll.scrollTo({left: target ? Math.max(0, target.offsetLeft - margin) : 0, top: target ? Math.max(0, target.offsetTop - top) : 0});
      };
      this.nav.append(availBtn);
    }
    if (civ.activeTechId) {
      const currentBtn = document.createElement('button');
      currentBtn.type = 'button';
      currentBtn.textContent = 'Current';
      currentBtn.onclick = () => {
        this.showAvailable(false);
        const activeCard = this.board.querySelector<HTMLElement>('.tech-card.active');
        if (activeCard) this.panTo(activeCard.offsetLeft - margin, activeCard.offsetTop - top);
      };
      this.nav.append(currentBtn);
    }
    this.showAvailable(this.filterAvailable && available.size > 0);
    let rail = 0;
    for (const tech of TECH_LIST) {
      const { x, y } = positions.get(tech.id)!;
      const known = civ.unlockedTechs.includes(tech.id),
        active = civ.activeTechId === tech.id;
      const status = known
        ? 'Researched'
        : active
          ? 'Active'
          : available.has(tech.id)
            ? 'Available'
            : 'Locked';
      for (const [index, pre] of tech.prerequisites.entries()) {
        const parent = positions.get(pre)!,
          x1 = parent.x + width,
          y1 = parent.y + height / 2;
        const y2 = y + height / 2 + (index - (tech.prerequisites.length - 1) / 2) * 8;
        const path = document.createElementNS(svg.namespaceURI, 'path');
        if (column(tech.id) - column(pre) === 1) {
          const mx = x1 + gapX * 0.5;
          path.setAttribute('d', `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x} ${y2}`);
        } else {
          const lane = x - 12 - index * 6;
          const gutterY = top - 14 + (rail++ % 4) * 3;
          path.setAttribute('d', `M${x1} ${y1} H${x1 + 12} V${gutterY} H${lane} V${y2} H${x}`);
        }
        path.setAttribute('data-from', pre);
        path.setAttribute('data-to', tech.id);
        path.setAttribute('class', civ.unlockedTechs.includes(pre) ? 'completed' : 'pending');
        svg.append(path);
      }
      const card = document.createElement('div');
      card.className = 'tech-card ' + status.toLowerCase();
      card.dataset.tech = tech.id;
      Object.assign(card.style, {
        left: x + 'px',
        top: y + 'px',
      });
      const heading = document.createElement('div');
      heading.className = 'tech-status';
      if (status === 'Locked') {
        const missing = tech.prerequisites.filter(id => !civ.unlockedTechs.includes(id));
        const requirements = document.createElement('span');
        requirements.textContent = 'Locked · Requires ' + missing.map(id => TECHS_BY_ID[id]!.name).join(' and ');
        heading.append(requirements);
      } else {
        heading.textContent = active ? 'Researching' : status;
      }
      const picks = recommendations.filter(pick => pick.techId === tech.id);
      if (picks.length) heading.append(advisorSeal(tech.name, picks, this.dialog.querySelector('#research-advice')!, techKey(tech.id)));
      const details = codexLink(techKey(tech.id));
      details.classList.add('tech-face');
      details.removeAttribute('title');
      const img = document.createElement('img');
      img.src = art('techs', tech.id);
      img.alt = '';
      const copy = document.createElement('span'), name = document.createElement('strong'), linkText = document.createElement('span');
      name.textContent = tech.name;
      linkText.textContent = 'View details';
      copy.append(name, linkText);
      details.replaceChildren(img, copy);
      const cost = document.createElement('span');
      cost.className = 'tech-cost';
      cost.id = 'research-cost-' + tech.id;
      const science = researchCost(civ, tech, state);
      const turns = turnsToFinish(science, civ.techProgress, scienceGain);
      cost.textContent =
        (active ? civ.techProgress + '/' : '') +
        science +
        ' science' + (civ.researchBoosts?.[tech.id] ? ' · ' + civ.researchBoosts[tech.id] + ' saved by insight' : '') +
        (known || status === 'Locked'
          ? ''
          : turns !== null
            ? ' · About ' + turns + (turns === 1 ? ' turn' : ' turns')
            : ' · No science income');
      const purpose = document.createElement('p');
      purpose.className = 'tech-purpose';
      purpose.id = 'research-payoff-' + tech.id;
      purpose.textContent = tech.purpose;
      card.append(heading, details, cost, purpose);
      if (tech.insight && !known && !civ.researchBoosts?.[tech.id]) {
        const hint = document.createElement('small');
        hint.className = 'tech-hint';
        hint.textContent = tech.insight.hint + ' for ' + tech.insight.percent + '% off.';
        hint.title = hint.textContent;
        card.append(hint);
      }
      if (active) {
        const progress = document.createElement('progress');
        progress.max = science;
        progress.value = civ.techProgress;
        progress.setAttribute('aria-label', 'Research progress');
        card.append(progress);
      }
      const footer = document.createElement('div');
      footer.className = 'tech-footer';
      const links = document.createElement('div');
      links.className = 'tech-unlocks';
      for (const key of unlocks.get(tech.id)!) {
        links.append(codexLink(key));
      }
      footer.append(links);
      if (status === 'Available') {
        const choose = document.createElement('button');
        choose.className = 'tech-choice hud-btn hud-btn-primary';
        choose.textContent = civ.activeTechId ? 'Switch' : 'Research';
        choose.setAttribute('aria-label', (civ.activeTechId ? 'Switch research' : 'Start research') + ': ' + tech.name);
        choose.setAttribute('aria-describedby', purpose.id + ' ' + cost.id);
        choose.onclick = () => {
          if (this.select(civ.id, tech.id) && this.prompted) this.dialog.close();
        };
        footer.append(choose);
      }
      card.append(footer);
      this.board.append(card);
    }
    this.scroll.scrollLeft = left;
    this.syncActiveEra();
    if (focused) {
      const card = this.board.querySelector<HTMLElement>(`[data-tech="${focused}"]`);
      (card?.querySelector<HTMLElement>('.tech-choice') ?? card?.querySelector<HTMLElement>('.tech-face'))
        ?.focus({ preventScroll: true });
    }
  }
}
