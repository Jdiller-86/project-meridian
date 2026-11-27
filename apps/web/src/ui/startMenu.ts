import { CIVS_BY_ID } from '@meridian/content';
import { createInitialGameState, type GameState } from '@meridian/sim-core';
import { loadCampaign, saveGameState, type CampaignSave } from '../storage/saveStore.js';
import { openingHistory } from './eventHistory.js';
import type { CodexModal } from './CodexModal.js';
import type { NewGameModal } from './NewGameModal.js';

type AutosaveStatus = 'ready' | 'unreadable' | 'write-failed';

export async function chooseCampaign(setup: NewGameModal, codex: CodexModal) {
  const choices = document.getElementById('campaign-choices')!;
  const status = document.getElementById('start-status')!;
  const resume = document.querySelector<HTMLButtonElement>('#start-continue')!;
  const manual = document.querySelector<HTMLButtonElement>('#start-manual')!;
  const fresh = document.querySelector<HTMLButtonElement>('#start-new')!;
  const [autoSlot, manualSlot] = await Promise.allSettled([
    loadCampaign('autosave'), loadCampaign('manual'),
  ]);
  const auto = autoSlot.status === 'fulfilled' ? autoSlot.value : null;
  const saved = manualSlot.status === 'fulfilled' ? manualSlot.value : null;
  const describe = (button: HTMLButtonElement, state: GameState) => {
    const human = state.civs.find(c => c.isHuman)!;
    const name = CIVS_BY_ID[human.templateId]?.name ?? human.templateId;
    button.querySelector('small')!.textContent = name + ' · Turn ' + state.turn;
    button.hidden = false;
  };
  if (auto) describe(resume, auto.state);
  if (saved) describe(manual, saved.state);
  status.textContent = autoSlot.status === 'rejected' || manualSlot.status === 'rejected'
    ? 'A save could not be read. You can still start a new campaign.' : '';
  choices.inert = false;
  return new Promise<CampaignSave & { autosaveStatus: AutosaveStatus }>((resolve) => {
    const enter = (campaign: CampaignSave, autosaveStatus: AutosaveStatus) => {
      choices.inert = true;
      status.textContent = 'Opening campaign…';
      resolve({ ...campaign, autosaveStatus });
    };
    if (auto) resume.onclick = () => enter(auto, 'ready');
    if (saved) manual.onclick = () => enter(saved, autoSlot.status === 'rejected' ? 'unreadable' : 'ready');
    document.getElementById('start-codex')!.onclick = () => codex.open();
    fresh.onclick = () => setup.open(async s => {
      choices.inert = true;
      status.textContent = 'Charting the world…';
      const game = createInitialGameState(s.seed, s.width, s.height, s.opponents + 1, s.player, s.difficulty,
        { worldType: s.worldType, startingForces: s.startingForces });
      const history = openingHistory(game);
      const tutorial = s.guided ? 'map' : undefined;
      const written = await saveGameState('autosave', game, history, tutorial).then(() => true, () => false);
      enter({ state: game, history, tutorial }, written ? 'ready' : 'write-failed');
    });
  });
}
