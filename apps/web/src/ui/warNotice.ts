import { CIVS_BY_ID } from '@meridian/content';
import { relation, type GameState } from '@meridian/sim-core';

export function wartimeOpponents(state: GameState, playerId: string) {
  return state.civs.filter(civ => civ.id !== playerId && civ.templateId !== 'barbarians' &&
    relation(state, playerId, civ.id).status === 'war');
}

export async function showWarNotice(state: GameState, aggressorId?: string) {
  if (state.winner) return;
  const player = state.civs.find(civ => civ.isHuman)!;
  const enemies = wartimeOpponents(state, player.id).filter(civ => !aggressorId || civ.id === aggressorId);
  if (!enemies.length) return;
  const rivals = enemies.map(civ => CIVS_BY_ID[civ.templateId]!);
  const names = new Intl.ListFormat('en').format(rivals.map(civ => civ.name));
  const dialog = document.querySelector<HTMLDialogElement>('#war-notice')!;
  const title = dialog.querySelector('h2')!;
  title.textContent = aggressorId ? names + ' declared war on you' : 'You are at war with ' + names;
  dialog.querySelector('p')!.textContent = aggressorId
    ? 'Your units and cities can now be attacked. Any trade agreements with ' + names + ' have ended.'
    : 'Your units and cities are open to attack.';
  dialog.querySelector('.war-courts')!.replaceChildren(...rivals.map(civ => {
    const court = document.createElement('figure');
    const image = document.createElement('img');
    image.src = '/assets/diplomacy/' + civ.id + '.webp';
    image.alt = '';
    const caption = document.createElement('figcaption');
    caption.textContent = civ.leader + ' · ' + civ.name;
    court.append(image, caption);
    return court;
  }));
  const acknowledged = new Promise<void>(resolve => {
    dialog.addEventListener('close', () => resolve(), {once: true});
  });
  dialog.showModal();
  title.focus();
  await acknowledged;
}
