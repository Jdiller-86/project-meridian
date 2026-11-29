import { CIVS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { unitUpgradeRoster, type GameState, type SimEvent } from '@meridian/sim-core';
import { campaignDate } from './campaignYear.js';
import { eraBonus, eras } from './codexEntries.js';
import { describeRefit } from './unitSelection.js';
import { unitPortrait } from './unitArt.js';
import './eraDispatch.css';

export function showEraDispatch(
  getState: () => GameState,
  upgrade: (unitId: string, target: string) => {events: SimEvent[]; recordError: string | undefined},
  arrival: boolean,
  save?: () => Promise<void>,
) {
  const dialog = document.querySelector<HTMLDialogElement>('#era-dispatch')!;
  const state = getState(), human = state.civs[state.activeCivIndex]!, nation = CIVS_BY_ID[human.templateId]!;
  const era = eras[human.era - 1]!, key = era.toLowerCase() as keyof typeof nation.eraBonuses;
  const title = document.getElementById('era-title')!, finish = dialog.querySelector<HTMLButtonElement>('#era-continue')!;
  const receipt = document.getElementById('era-result')!;
  title.textContent = arrival ? 'The ' + era + ' Era' : 'Review your forces';
  document.getElementById('era-date')!.textContent = nation.name + ' · ' + campaignDate(state) + ' · Turn ' + state.turn;
  dialog.querySelector<HTMLImageElement>('#era-seal')!.src = '/assets/ui/eras/frames/era_' + key + '.png';
  document.getElementById('era-arrival')!.hidden = !arrival;
  if (arrival) {
    dialog.querySelector<HTMLImageElement>('#era-painting')!.src = '/assets/ui/eras/' + key + '-panorama.webp';
    document.getElementById('era-bonus')!.textContent = TECHS_BY_ID[human.pendingEraTech!]!.name +
      ' brings ' + nation.name + ' into the ' + era + ' Era. ' + eraBonus(nation, era) + '.';
  }
  receipt.textContent = '';
  finish.textContent = arrival ? 'Continue' : 'Return to map';
  finish.onclick = () => dialog.close();
  let pending = false;
  dialog.oncancel = event => { if (pending) event.preventDefault(); };
  function render() {
    const live = getState(), civ = live.civs[live.activeCivIndex]!;
    const roster = unitUpgradeRoster(live, civ.id);
    document.getElementById('era-gold')!.textContent = civ.gold.toLocaleString('en-US') + ' gold';
    const help = document.getElementById('era-instructions')!;
    help.textContent = 'Upgrade on home territory. Units keep their health and experience and spend their remaining movement.';
    if (!roster.length) {
      const next = Object.values(live.units).filter(u => u.ownerCivId === civ.id)
        .map(u => UNITS_BY_ID[u.typeId]!).filter(u => u.upgradesTo)
        .map(from => ({from, to: UNITS_BY_ID[from.upgradesTo!]!}))
        .sort((a,b) => a.to.era - b.to.era || a.to.cost - b.to.cost)[0];
      help.textContent = next?.to.unlockTech ? 'Research ' + TECHS_BY_ID[next.to.unlockTech]!.name + ' to upgrade ' +
        next.from.name + ' to ' + next.to.name + '.' : 'Your current forces have no further unit upgrades.';
    }
    const cities = Object.values(live.cities);
    document.getElementById('era-units')!.replaceChildren(...roster.map(({unit,target,costGold,reason}) => {
      const row = document.createElement('li'), portrait = document.createElement('img'), copy = document.createElement('div');
      portrait.src = unitPortrait(target.id, unit.isArmy); portrait.alt = '';
      const name = document.createElement('strong'), detail = document.createElement('small');
      const current = UNITS_BY_ID[unit.typeId]!, strength = document.createElement('span');
      name.textContent = current.name + (unit.isArmy ? ' army' : '') + ' → ' + target.name;
      strength.textContent = describeRefit(current,target,unit.isArmy);
      const city = cities.find(c => c.pos.x === unit.pos.x && c.pos.y === unit.pos.y);
      detail.textContent = (city?.name ?? 'Tile (' + unit.pos.x + ', ' + unit.pos.y + ')') + ' · ' +
        (unit.veteranTier ? 'Veteran ' + unit.veteranTier + ' · ' : '') + unit.hp + '/' + unit.maxHp + ' HP' + (reason ? ' · ' + reason : '');
      copy.append(name,strength,detail);
      const buy = document.createElement('button');
      buy.className = 'hud-btn'; buy.disabled = !!reason; buy.textContent = 'Upgrade · ' + costGold + ' gold';
      buy.setAttribute('aria-label', name.textContent + ', ' + detail.textContent + ', upgrade for ' + costGold + ' gold');
      buy.onclick = async () => {
        if (pending) return;
        const {events, recordError} = upgrade(unit.id,target.id);
        if (recordError !== undefined) {
          receipt.textContent = 'Order not recorded. Your unit was not upgraded. ' + recordError;
        } else if (!events.some(e => e.type === 'UNIT_UPGRADED' && e.unitId === unit.id)) {
          receipt.textContent = 'Upgrade unavailable. Review the current requirements.';
        } else {
          const success = target.name + ' refitted for ' + costGold + ' gold.';
          if (save) {
            pending = true;
            for (const button of dialog.querySelectorAll('button')) button.disabled = true;
            receipt.textContent = 'Saving refit…';
            try {
              await save();
              receipt.textContent = success;
            } catch {
              receipt.textContent = 'The refit was applied but could not be saved. Use Save to try again.';
            } finally {
              pending = false;
              finish.disabled = false;
            }
          } else {
            receipt.textContent = success;
          }
        }
        render();
        (dialog.querySelector<HTMLButtonElement>('#era-units button:enabled') ?? finish).focus({preventScroll:true});
      };
      row.append(portrait,copy,buy);
      return row;
    }));
  }
  render();
  const done = new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), {once:true}));
  dialog.showModal();
  dialog.querySelector('.era-pages')!.scrollTop = 0;
  title.focus({preventScroll:true});
  return done;
}
