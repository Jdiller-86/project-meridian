import { GOVERNMENTS_BY_ID, type TechDef } from '@meridian/content';
import { articleKey, eras, governmentBenefit } from './codexEntries.js';
import { codexLink } from './codexLinks.js';

type Government = NonNullable<TechDef['governments']>[number];

export function governmentRow(g: Government, current: string | undefined, adopt: (id: string) => void) {
  const row = document.createElement('div'), image = document.createElement('img');
  row.className = 'government-row';
  image.src = '/assets/' + g.art;
  image.alt = '';
  const copy = document.createElement('div'), benefit = document.createElement('small');
  benefit.textContent = governmentBenefit(g);
  copy.append(codexLink(articleKey('unlocks/' + g.id)), benefit);
  row.append(image, copy);
  if (current === g.id) {
    const active = document.createElement('strong');
    active.textContent = 'In power';
    row.append(active);
  } else {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hud-btn';
    button.textContent = 'Adopt';
    button.setAttribute('aria-label', 'Adopt ' + g.name);
    button.onclick = () => adopt(g.id);
    row.append(button);
  }
  return row;
}

export async function chooseGovernment(tier: TechDef, current?: string): Promise<string> {
  const dialog = document.querySelector<HTMLDialogElement>('#government-choice')!;
  const name = current ? GOVERNMENTS_BY_ID[current]!.name : 'local rule';
  dialog.querySelector('#government-context')!.textContent = tier.name + ' unlocks three ' +
    eras[tier.era - 1] + ' governments. Your cities currently follow ' + name + '.';
  dialog.querySelector('.government-options')!.replaceChildren(...tier.governments!.map(g =>
    governmentRow(g, current, id => dialog.close(id))));
  dialog.querySelector<HTMLButtonElement>('#government-later')!.onclick = () => dialog.close('');
  dialog.returnValue = '';
  dialog.showModal();
  dialog.querySelector<HTMLElement>('h2')!.focus();
  await new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), {once:true}));
  return dialog.returnValue;
}
