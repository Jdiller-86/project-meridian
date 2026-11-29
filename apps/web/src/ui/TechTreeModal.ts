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

import { advisorSeal } from './advisorSeal.js';

const gapX = 52,
  gapY = 16,
  top = 82,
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

export class TechTreeModal {
  private readonly dialog = document.querySelector<HTMLDialogElement>('#tech-modal')!;
  private readonly board = this.dialog.querySelector<HTMLElement>('.tree-board')!;
  private readonly scroll = this.dialog.querySelector<HTMLElement>('.tree-scroll')!;
  private readonly nav = this.dialog.querySelector<HTMLElement>('.era-nav')!;
  constructor(
    private readonly select: (civId: string, techId: string) => boolean,
    private readonly adopt: (civId: string, governmentId: string) => void,
  ) {
    this.dialog.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () =>
      this.dialog.close();
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
  }
  private renderedState?: GameState;

  private prompted = false;

  open(state: GameState, prompted = false) {
    this.prompted = prompted;
    this.renderedState = undefined;
    this.dialog.querySelector<HTMLDetailsElement>('#tree-government')!.open = false;
    this.dialog.showModal();
    this.render(state);
    const civ = state.civs.find((c) => c.isHuman)!;
    const target =
      this.board.querySelector<HTMLElement>('.tech-card.active') ??
      (prompted ? this.board.querySelector<HTMLElement>('.tech-card.available') : null) ??
      this.board.querySelector<HTMLElement>('[data-era="' + civ.era + '"]');
    if (target)
      this.scroll.scrollTo({
        left: target.offsetLeft - margin,
        top: Math.max(0, target.offsetTop - top),
      });
  }
  render(state: GameState) {
    if (!this.dialog.open || state === this.renderedState) return;
    this.renderedState = state;
    const touch = matchMedia('(any-pointer: coarse)').matches;
    const width = touch ? 264 : 240,
      height = touch ? 310 : 274;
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
    this.board.style.width = sizeX + 'px';
    this.board.style.height = sizeY + 'px';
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
    for (const [i, name] of eras.entries()) {
      const techs = TECH_LIST.filter((t) => t.era === i + 1);
      if (!techs.length) continue;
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
      jump.textContent = name;
      jump.onclick = () => this.scroll.scrollTo({ left: start - margin, top: 0 });
      this.nav.append(jump);
    }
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
        const y2 = y + height / 2 + index * 5;
        const path = document.createElementNS(svg.namespaceURI, 'path');
        const lane = x - 14 - index * 7;
        const elbow =
          column(tech.id) - column(pre) > 1
            ? `H${x1 + 14} V${58 + 3 * (rail++ % 6)} H${lane}`
            : `H${lane}`;
        path.setAttribute('d', `M${x1} ${y1} ${elbow} V${y2} H${x}`);
        path.setAttribute('class', civ.unlockedTechs.includes(pre) ? 'completed' : '');
        svg.append(path);
      }
      const card = document.createElement('div');
      card.className = 'tech-card ' + status.toLowerCase();
      card.dataset.tech = tech.id;
      Object.assign(card.style, {
        left: x + 'px',
        top: y + 'px',
        width: width + 'px',
        height: height + 'px',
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
      const science = researchCost(civ, tech, state),
        turns = Math.max(1, Math.ceil((science - civ.techProgress) / scienceGain));
      cost.textContent =
        (active ? civ.techProgress + '/' : '') +
        science +
        ' science' + (civ.researchBoosts?.[tech.id] ? ' · ' + civ.researchBoosts[tech.id] + ' saved by insight' : '') +
        (known || status === 'Locked'
          ? ''
          : scienceGain
            ? ' · ' + turns + (turns === 1 ? ' turn' : ' turns')
            : ' · No income');
      const purpose = document.createElement('p');
      purpose.className = 'tech-purpose';
      purpose.textContent = tech.purpose;
      card.append(heading, details, purpose, cost);
      if (tech.insight && !known && !civ.researchBoosts?.[tech.id]) {
        const hint = document.createElement('small');
        hint.className = 'tech-cost';
        hint.textContent = tech.insight.hint + ' for ' + tech.insight.percent + '% off.';
        card.append(hint);
      }
      if (active) {
        const progress = document.createElement('progress');
        progress.max = science;
        progress.value = civ.techProgress;
        progress.setAttribute('aria-label', 'Research progress');
        card.append(progress);
      }
      const links = document.createElement('div');
      links.className = 'tech-unlocks';
      for (const key of unlocks.get(tech.id)!) {
        links.append(codexLink(key));
      }
      card.append(links);
      if (status === 'Available') {
        const choose = document.createElement('button');
        choose.className = 'tech-choice hud-btn hud-btn-primary';
        choose.textContent = civ.activeTechId ? 'Switch research' : 'Start research';
        choose.setAttribute('aria-label', choose.textContent + ': ' + tech.name);
        choose.onclick = () => {
          if (this.select(civ.id, tech.id) && this.prompted) this.dialog.close();
        };
        card.append(choose);
      }
      this.board.append(card);
    }
    this.scroll.scrollLeft = left;
    if (focused) {
      const card = this.board.querySelector<HTMLElement>(`[data-tech="${focused}"]`);
      (card?.querySelector<HTMLElement>('.tech-choice') ?? card?.querySelector<HTMLElement>('.tech-face'))
        ?.focus({ preventScroll: true });
    }
  }
}
