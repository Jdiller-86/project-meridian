import type { AdvisorOffice } from '@meridian/sim-core';
import { offices, portrait } from './AdvisorCouncil.js';

export function advisorSeal(name: string, picks: { office: AdvisorOffice; reason: string }[], panel: HTMLElement) {
  const badge = document.createElement('button');
  badge.className = 'research-seals';
  const advisors = picks.map(pick => offices[pick.office]).join(', ');
  badge.setAttribute('aria-label', name + ' recommended by ' + advisors + '. Read advice.');
  badge.title = 'Recommended by ' + advisors;
  badge.popoverTargetElement = panel;
  for (const pick of picks) {
    const face = document.createElement('img');
    face.src = portrait(pick.office);
    face.alt = '';
    badge.append(face);
  }
  badge.onclick = () => {
    panel.querySelector('h3')!.textContent = 'Advice on ' + name;
    panel.querySelector('dl')!.replaceChildren(...picks.flatMap(pick => {
      const office = document.createElement('dt'), reason = document.createElement('dd');
      office.textContent = offices[pick.office] + ' advisor';
      reason.textContent = pick.reason;
      return [office, reason];
    }));
  };
  return badge;
}
