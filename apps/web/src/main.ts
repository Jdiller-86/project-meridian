import './ui/CartographyDropdown.js';
import { bindSettings } from './ui/settings.js';
import { Minimap } from './ui/Minimap.js';
import { NewGameModal } from './ui/NewGameModal.js';
import { CodexModal } from './ui/CodexModal.js';
import { showInterfaceTour } from './ui/interfaceTour.js';
import { CampaignGuide } from './ui/CampaignGuide.js';
import { openSaveLibrary } from './ui/saveLibrary.js';
import { openScenarioAtlas } from './ui/scenarioAtlas.js';
import { chooseCampaign } from './ui/startMenu.js';
import { awaitsOrders, foundingSettler, nextReadyUnit } from './ui/unitSelection.js';
import './style.css';
import './ui/startMenu.css';
import './ui/folioControls.css';
import { bindInterfaceFeedback } from './ui/interfaceFeedback.js';
import { SoundManager } from './audio/SoundManager.js';
import { CIVS_BY_ID, UNITS_BY_ID, SCENARIOS } from '@meridian/content';
import {
  applyCommand,
  createSoloCampaign, createScenarioGame,
  getTileVisibility,
  isEliminated,
  runAiTurn,
  pendingGovernmentTier,
  relation, surpriseWarReactions, TRADE_DURATION,
  type CommandResult,
  type GridCoord,
  type GameCommand,
  type GameState,
  type SimEvent,
} from '@meridian/sim-core';
import type { IsoMapView } from './renderer/IsoMapView.js';
import { newSlot, saveGameState } from './storage/saveStore.js';
import { recordCampaign } from './storage/campaignReport.js';
import { wartimeSummary } from './ui/majorEvents.js';
import { playerCombatants } from './ui/combatParticipants.js';
import { bindEventHistory, campaignEvents, openingHistory } from './ui/eventHistory.js';
import { chooseGovernment } from './ui/governmentChoice.js';
import { showEraDispatch } from './ui/eraDispatch.js';
import { showNotices } from './ui/eventNotice.js';
import { bindRallyOrders } from './ui/rallyOrders.js';
import { HudController } from './ui/HudController.js';
import { resumeKey, UpdateDispatch } from './ui/updateDispatch.js';

const updates = new UpdateDispatch();

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Missing #app container');

  bindInterfaceFeedback();
  const music = document.querySelector<HTMLAudioElement>('#soundtrack')!;
  const sound = new SoundManager(music);
  document.addEventListener('close', (event) => {
    if (event.target instanceof Element && event.target.matches('dialog'))
      sound.paper('close');
  }, true);
  document.addEventListener('toggle', (event) => {
    const menu = event.target;
    if (!(menu instanceof HTMLElement)) return;
    if (event.newState === 'open' && menu.matches('#tech-modal, #codex-modal, #advisor-council, #victory-screen'))
      sound.paper('open');
    if (event.newState === 'closed' && !menu.closest('dialog:not([open])') &&
        menu.matches('#header-actions, #stack-roster, .cartography-list, .minimap-frame'))
      sound.paper('close');
  }, true);
  const titleSound = document.getElementById('start-sound')!;
  const mute = document.getElementById('btn-mute')!;
  const updateSound = () => {
    const icon = '/assets/ui/controls/frames/ctrl_audio_' + (sound.muted ? 'mute' : 'on') + '.png';
    mute.querySelector('img')!.src = titleSound.querySelector('img')!.src = icon;
    const label = sound.muted ? 'Enable game sounds' : 'Mute game sounds';
    mute.setAttribute('aria-pressed', String(sound.muted));
    mute.setAttribute('aria-label', label);
    mute.dataset.tip = label;
    titleSound.setAttribute('aria-pressed', String(sound.muted));
    titleSound.setAttribute('aria-label', label);
    titleSound.dataset.tip = label;
  };
  titleSound.onclick = mute.onclick = () => { sound.toggle(); updateSound(); };
  updateSound();
  const settings = bindSettings(sound);
  const setup = new NewGameModal();
  const codex = new CodexModal();
  let resume: {id:string; unit:string | null} | null = null;
  try {
    resume = JSON.parse(sessionStorage.getItem(resumeKey) ?? 'null');
    sessionStorage.removeItem(resumeKey);
  } catch { /* Ordinary starts also work without session storage. */ }
  const campaign = await chooseCampaign(setup, codex, resume?.id);
  const shared=campaign.shared;
  let { state, history, campaignId } = campaign;
  if (!shared) recordCampaign(campaignId,state,history);
  const refreshHistory = bindEventHistory(() => history, () => state, () => hud.openVictoryCounsel());
  sound.setCampaign(state.civs.find(c => c.isHuman)!, campaign.isNew ? 'start' : 'load');
  const hudRoot = document.getElementById('hud')!;
  const openingUnit = (position: GameState, tutorial?: string) => foundingSettler(position)?.id ??
    (tutorial?.includes('first:') && position.turn <= 3 ? nextReadyUnit(position,null)?.id : null) ?? null;
  let selectedUnitId: string | null = openingUnit(state,campaign.tutorial);
  if (resume?.id === campaignId && (!resume.unit || state.units[resume.unit]?.ownerCivId === state.civs.find(c => c.isHuman)?.id))
    selectedUnitId = resume.unit;

  let busy = true;
  let mapView: IsoMapView;
  let hud: HudController;
  let guide: CampaignGuide;

  // Keep early orders and normal end-turn saves in order, even if compression finishes out of order.
  let writingSave = Promise.resolve();
  function saveCurrent(tutorial?: string) {
    const slot = campaignId, position = state, entries = history.slice();
    writingSave = writingSave.catch(() => {}).then(() => saveGameState(slot,position,entries,tutorial));
    return writingSave;
  }

  const syncAll = (nextState: GameState, events: SimEvent[] = [], musicChange: 'start' | 'load' | 'update' = 'update') => {
    if (musicChange !== 'update') rally.close();
    sound.play(events);
    state = nextState;
    if (!shared && (musicChange !== 'update' || events.some(e => e.type === 'VICTORY' ||
      (e.type === 'CIV_ELIMINATED' && state.civs.some(c => c.isHuman && c.id === e.civId)))))
      recordCampaign(campaignId,state,history);
    refreshHistory();
    sound.setCampaign(state.civs.find(c => c.isHuman)!, musicChange);
    for (const ev of events) {
      if (
        ev.type === 'ARMY_FORMED' &&
        state.units[ev.armyId]?.ownerCivId === state.civs.find((c) => c.isHuman)?.id
      ) {
        selectedUnitId = ev.armyId;
      }
    }
    if (
      selectedUnitId &&
      state.units[selectedUnitId]?.ownerCivId !== state.civs.find((c) => c.isHuman)?.id
    ) {
      selectedUnitId = null;
    }
    mapView.setState(state, events, selectedUnitId);
    hud.setState(state, selectedUnitId, events);
    guide.observe(events);
  };

  const issueCommand = (cmd: GameCommand, onRecordError = (reason: string) => hud.showToast(reason)) => {
    const res = applyCommand(state, cmd);
    if (shared && cmd.type !== 'AI_CHOICE' && cmd.type !== 'SET_AI_VICTORY_PATH' && cmd.type !== 'SET_AI_OPERATION' && !res.events.some(e => e.type==='COMMAND_REJECTED')) {
      try { shared.record(cmd); }
      catch(e) { onRecordError(e instanceof Error ? e.message : 'Orders could not be saved on this device.'); return []; }
    }
    const current = selectedUnitId ? state.units[selectedUnitId] : undefined;
    const remaining = current && res.nextState.units[current.id];
    const finished = current && (remaining
      ? (current.movesLeft > 0 && remaining.movesLeft <= 0) || (!current.march && !!remaining.march) ||
        (!current.autoExplore && !!remaining.autoExplore)
      : res.events.some(ev => ev.type === 'COMBAT_RESOLVED' && ev.attackerId === current.id));
    const boarding = res.events.find(e => e.type === 'CARGO_CHANGED' && e.embarked);
    if (boarding?.type === 'CARGO_CHANGED' && current?.id === boarding.unitId) {
      selectedUnitId = boarding.shipId;
    } else if (finished || (guide.firstCampaign && state.turn <= 3 && cmd.type === 'FOUND_CITY' && res.events.some(e => e.type === 'CITY_FOUNDED'))) {
      selectedUnitId = nextReadyUnit(res.nextState, current?.id ?? null, Object.keys(state.units))?.id ?? null;
    }
    const { records, notices } = campaignEvents(state, res.nextState, res.events);
    history.push(...records);
    const previousCities = state.cities;
    syncAll(res.nextState, res.events);
    void showNotices(notices);
    if (guide.firstCampaign && !shared && !busy && state.turn <= 3 && res.events.length &&
        !res.events.some(event => event.type === 'COMMAND_REJECTED'))
      void saveCurrent(guide.progress).catch(() => hud.showToast('Could not save this order. Use Save to try again.'));
    if (previousCities !== state.cities) {
      const player = state.civs.find(c => c.isHuman)!;
      const needsProduction = Object.values(state.cities).some(city => {
        const before = previousCities[city.id];
        return city.ownerCivId === player.id && !city.productionQueue.length &&
          (before?.ownerCivId !== player.id || before.productionQueue.length > 0);
      });
      if (needsProduction) hud.promptDecisions();
    }
    if (finished && selectedUnitId && cmd.type !== 'RALLY_UNITS') {
      const { x, y } = state.units[selectedUnitId]!.pos;
      mapView.panToTile(x, y);
    }
    return res.events;
  };

  const dispatch = (cmd: GameCommand) => {
    if (busy) return;
    if (cmd.type !== 'ATTACK_TILE' || !cmd.surpriseWarOn) return issueCommand(cmd);
    const dialog = document.querySelector<HTMLDialogElement>('#surprise-war')!;
    const attacker = state.units[cmd.attackerId], victim = cmd.surpriseWarOn;
    if (!attacker || dialog.open) return;
    const nation = (id: string) => CIVS_BY_ID[state.civs.find(c => c.id === id)!.templateId]!.name;
    const target = nation(victim), pair = relation(state, attacker.ownerCivId, victim);
    const pacts = [pair.status === 'alliance' && 'alliance', (pair.friendshipUntil ?? 0) > state.turn && 'friendship',
      (pair.treaty || (pair.truceUntil ?? 0) > state.turn) && 'peace treaty', pair.deals.length > 0 && 'supply agreements'].filter((s): s is string => !!s);
    dialog.querySelector('h2')!.textContent = 'Attack ' + target + '?';
    dialog.querySelector('#surprise-terms')!.textContent = 'Your ' + UNITS_BY_ID[attacker.typeId]!.name +
      ' will attack and start a war with ' + target + '.' + (pacts.length ? ' This ends your ' + new Intl.ListFormat('en').format(pacts) + '.' : '');
    const reactions = surpriseWarReactions(state, attacker.ownerCivId, victim);
    const opinion = dialog.querySelector<HTMLElement>('#surprise-opinion')!;
    opinion.hidden = !reactions.length;
    opinion.textContent = 'Reactions to this attack (' + TRADE_DURATION + ' turns) · ' + reactions.map(r => nation(r.observer) +
      ' ' + (r.change > 0 ? '+' : '−') + Math.abs(r.change)).join(' · ');
    const turn = state.turn;
    dialog.returnValue = '';
    dialog.onclose = () => {
      if (dialog.returnValue === 'attack' && !busy && state.turn === turn && selectedUnitId === cmd.attackerId) issueCommand(cmd);
    };
    dialog.showModal();
    return undefined;
  };

  const rally = bindRallyOrders(() => state, () => selectedUnitId,
    () => !busy && !state.winner && !!state.civs[state.activeCivIndex]?.isHuman,
    (ids,picking,target) => mapView.setRally(ids,picking,target),
    (unitIds,target) => dispatch({type:'RALLY_UNITS',unitIds,target}));

  const reviewUpgrades = (arrival: boolean) => showEraDispatch(() => state,
    (unitId, targetTypeId) => {
      let recordError: string | undefined;
      const events = issueCommand({type:'UPGRADE_UNIT', unitId, targetTypeId}, reason => { recordError = reason; });
      return {events, recordError};
    }, arrival, shared ? undefined : () => saveCurrent(guide.progress));

  async function offerTurnBriefing() {
    const human = state.civs[state.activeCivIndex]!;
    if (!human.isHuman || state.winner || isEliminated(state, human)) return;
    if (human.pendingEraTech) {
      await reviewUpgrades(true);
      issueCommand({type:'ACKNOWLEDGE_ERA', civId:human.id, techId:human.pendingEraTech});
      if (!shared) await saveCurrent(guide.progress).catch(() =>
        hud.showToast('Could not save the era review. Use Save to try again.'));
    }
    const tier = pendingGovernmentTier(human);
    if (!tier) return;
    const choice = await chooseGovernment(tier, human.governmentId);
    issueCommand(choice ? {type:'ADOPT_GOVERNMENT', civId:human.id, governmentId:choice}
      : {type:'DEFER_GOVERNMENT', civId:human.id, techId:tier.id});
    if (!shared) await saveCurrent(guide.progress).catch(() =>
      hud.showToast('Could not save this decision. Use Save to try again.'));
  }

  async function storageAction(action: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    hudRoot.inert = true;
    hud.setBusy(true);
    try {
      await action();
    } catch {
      hud.showToast(failure);
    } finally {
      busy = false;
      hudRoot.inert = false;
      hud.setBusy(false);
    }
  }

  const actions = document.getElementById('header-actions')!;
  const menu = document.getElementById('btn-actions')!;
  const reference = actions.querySelector('.header-reference')!;
  const compact = matchMedia('(max-width: 1379px)');
  const tablet = matchMedia('(min-width: 1130px) and (max-width: 1379px)');
  const layoutActions = () => {
    if (tablet.matches) menu.before(reference);
    else actions.prepend(reference);
    if (compact.matches) actions.setAttribute('popover', 'auto');
    else actions.removeAttribute('popover');
  };
  compact.addEventListener('change', layoutActions);
  tablet.addEventListener('change', layoutActions);
  layoutActions();
  actions.addEventListener('click', event => {
    if (!(event.target instanceof Element) || !actions.matches(':popover-open')) return;
    const button = event.target.closest('button');
    if (button && !button.hasAttribute('aria-pressed')) actions.hidePopover();
  });
  // Dialogs opened from the compact menu return focus to its visible trigger.
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      if (compact.matches && document.activeElement === document.body) menu.focus();
    });
  }

  const resumeGuide = async (saved?: string) => {
    if (saved === 'welcome') {
      saved = await guide.welcome() ? 'tour:overview' : undefined;
      if (!saved && !shared) await saveCurrent().catch(() => hud.showToast('Could not save tutorial preferences.'));
    }
    if (!saved?.startsWith('tour:')) {
      guide.restore(saved);
      return;
    }
    const [step, priorGuide] = saved.slice(5).split('|');
    const returnTo = priorGuide === undefined ? 'field:' : priorGuide || undefined;
    guide.restore();
    const ready = nextReadyUnit(state, null);
    if (!selectedUnitId && ready) selectUnit(ready.id);
    const saveProgress = (progress: string) => {
      if (shared) return Promise.resolve();
      const marker = progress === 'field:' ? returnTo : priorGuide === undefined ? progress : progress + '|' + priorGuide;
      return saveCurrent(marker).catch(() =>
        hud.showToast('Could not save tutorial progress. Use Save to try again.'));
    };
    await showInterfaceTour(step || 'overview', saveProgress);
    guide.restore(returnTo);
  };

  function showScenarioOpening() {
    const index = SCENARIOS.find(s => s.id === state.scenarioId)?.openingUnit;
    const unit = index !== undefined && state.units['expedition_' + index];
    if (unit) selectUnit(unit.id,unit.pos);
  }
  const startFresh = (fresh:GameState, guided = false) => storageAction(async () => {
    const opening = openingHistory(fresh);
    await saveCurrent(guide.progress);
    const id = newSlot('campaign');
    await saveGameState(id, fresh, opening, guided ? 'welcome' : undefined);
    campaignId = id;
    history = opening;
    selectedUnitId = foundingSettler(fresh)?.id ?? null;
    syncAll(fresh, [], 'start');
    guide.restore();
    mapView.centerOnHome();
    if (guided) await resumeGuide('welcome');
    if (fresh.scenarioId) showScenarioOpening();
    else hud.promptDecisions();
  }, 'Could not start the campaign. Check browser storage and try again.');
  const newCampaign = () => setup.open(s => startFresh(createSoloCampaign(s.seed,s.width,s.height,s.opponents+1,s.player,s.difficulty,
    {worldType:s.worldType,startingForces:s.startingForces}), s.guided));
  document.getElementById('endgame-scenarios')!.onclick = () => {
    const next = SCENARIOS[SCENARIOS.findIndex(s => s.id === state.scenarioId) + 1];
    openScenarioAtlas({initial:next?.id ?? state.scenarioId, start:id => startFresh(createScenarioGame(id))});
  };

  const selectUnit = (unitId: string | null, centerPos?: GridCoord) => {
    rally.close();
    if (unitId && unitId !== selectedUnitId) sound.tap();
    selectedUnitId = unitId;
    mapView.setSelectedUnit(unitId);
    if (centerPos) mapView.panToTile(centerPos.x, centerPos.y);
    hud.setState(state, selectedUnitId);
    guide?.resetInspection();
  };
  hud = new HudController(state, {
    history: () => history,
    onReviewUpgrades: async () => {
      if (busy) return;
      await storageAction(() => reviewUpgrades(false), 'Could not open the upgrade review.');
      // Let the browser finish closing the dialog and removing the HUD's inert state.
      requestAnimationFrame(() => {
        if (!document.querySelector('dialog[open]'))
          (document.getElementById('btn-review-upgrades') ?? document.getElementById('btn-end-turn'))?.focus({preventScroll:true});
      });
    },
    takeSharedRecap: shared?.takeRecap,
    campaignKey: () => shared ? 'table.' + shared.id : campaignId,
    onLoyaltySurvey:cityId=>mapView.showLoyalty(cityId),
    dispatch,
    onSelectUnit: selectUnit,
    onToggleMove: (group) => mapView.toggleMoveMode(group),
    onToggleAttack: () => mapView.toggleAttackMode(),
    async onEndTurn(continueConquest = false) {
      if (busy) return;
      rally.close();
      busy = true;
      const status = document.getElementById('ai-status')!;
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      try {
        hud.setBusy(true);
        if (shared) {
          status.textContent='Sealing orders…';
          try {await shared.finish();}
          catch(e) {hud.showToast(e instanceof Error ? e.message : 'Turn delivery failed. Try End Turn again.');}
          return;
        }
        status.textContent = 'AI Turns…';
        hudRoot.setAttribute('aria-busy', 'true');
        const human = state.civs.find((c) => c.isHuman)!;
        // The archived result may have stopped between civilizations. Resume that exact seat.
        const end = applyCommand(state, { type: continueConquest ? 'CONTINUE_CONQUEST' : 'END_TURN', civId: human.id });
        if (end.events.some(e => e.type === 'COMMAND_REJECTED')) return;
        const { records, notices } = campaignEvents(state, end.nextState, end.events);
        history.push(...records);
        syncAll(end.nextState, end.events);
        await showNotices(notices.filter(notice => !notice.journalOnlyBetweenTurns));
        const fastPlayback = settings.fastRivalTurns();
        while (!state.winner && !isEliminated(state, human) && !state.civs[state.activeCivIndex]!.isHuman) {
          // Even in fast playback, yield between seats so the browser can paint and handle input.
          await wait(fastPlayback ? 0 : 20);
          const active = state.civs[state.activeCivIndex]!;
          const name = CIVS_BY_ID[active.templateId]?.name ?? 'Barbarians';
          status.textContent = 'AI Turns… ' + name;
          const steps: (CommandResult & ReturnType<typeof campaignEvents>)[] = [];
          let previous = state;
          const result = runAiTurn(state, (step) => {
            const { notices, records } = campaignEvents(previous, step.nextState, step.events);
            const observer = step.nextState.civs.find((c) => c.isHuman)!;
            const visible = (p: GridCoord) =>
              getTileVisibility(observer, p.x, p.y, state.map.width) === 'VISIBLE';
            const shown = step.events.filter((e) => {
              switch (e.type) {
                case 'GLOBAL_ALERT':
                case 'VICTORY':
                  return true;
                case 'UNIT_MOVED':
                  return step.nextState.units[e.unitId]?.ownerCivId === human.id || (visible(e.to) && visible(e.from));
                case 'AUTO_EXPLORE_CHANGED':
                case 'MOVE_ORDER_CHANGED':
                  return step.nextState.units[e.unitId]?.ownerCivId === human.id;
                case 'COMBAT_RESOLVED':
                case 'RANGED_ATTACK_RESOLVED':
                  // Losing the last scout can put the battle tile back under fog.
                  return visible(e.target) || !!playerCombatants(previous, e, human.id) ||
                    (e.type === 'COMBAT_RESOLVED' && !!e.capturedCityId && previous.cities[e.capturedCityId]?.ownerCivId === human.id);
                case 'CITY_FOUNDED':
                  return visible(e.pos);
                case 'ARMY_FORMED':
                  return visible(e.tile);
                case 'LOYALTY_CHANGED':
                  return step.nextState.cities[e.cityId]?.ownerCivId === human.id;
                case 'CITY_FLIPPED':
                  return e.from === human.id || e.to === human.id;
                case 'DIPLOMACY_CHANGED':
                  return e.targetCivId === human.id;
                case 'DIPLOMACY_OFFER_RECEIVED':
                  return e.offer.toCivId === human.id;
                case 'DIPLOMACY_OFFER_RESOLVED':
                  return e.fromCivId === human.id || e.toCivId === human.id;
                default:
                  return false;
              }
            });
            previous = step.nextState;
            if (shown.length || records.length) steps.push({ nextState: step.nextState, events: shown, notices, records });
          });
          for (const step of steps) {
            const movement = step.events.find((e) => e.type === 'UNIT_MOVED');
            const unit = movement && step.nextState.units[movement.unitId];
            if (unit) status.textContent = (unit.ownerCivId === human.id ? 'Your orders' : 'AI Turns… ' + name) +
              ' · ' + UNITS_BY_ID[unit.typeId]!.name + ' moves';
            history.push(...step.records);
            syncAll(step.nextState, step.events);
            await showNotices(step.notices.filter(notice => !notice.journalOnlyBetweenTurns));
            if (!fastPlayback && step.events.length) {
              const battle = step.events.some(e => e.type === 'COMBAT_RESOLVED' || e.type === 'RANGED_ATTACK_RESOLVED');
              await wait(battle ? 850 : 230);
            }
          }
          syncAll(result.nextState);
        }
        if (!state.winner && !awaitsOrders(selectedUnitId ? state.units[selectedUnitId] : undefined)) {
          const next = nextReadyUnit(state, selectedUnitId);
          if (next) selectUnit(next.id, next.pos);
        }
        if (continueConquest || state.turn % 5 === 0 || state.winner || isEliminated(state,human)) recordCampaign(campaignId,state,history);
        await saveCurrent(guide.progress).catch(() =>
            hud.showToast('Autosave failed. Use Save to try a manual save.'),
          );
        await offerTurnBriefing();
      } finally {
        busy = false;
        hud.setBusy(false);
        hudRoot.removeAttribute('aria-busy');
        status.textContent = '';
        hud.promptDecisions();
        if (!state.winner && state.civs[state.activeCivIndex]?.isHuman) updates.startTurn();
      }
    },
    onSave() {
      if (shared) return hud.showToast('Your orders are saved on this device until you end the turn.');
      return storageAction(async () => {
        const {saved} = await openSaveLibrary('save', campaignId, {state, history, tutorial: guide.progress});
        if (saved) hud.showToast('Game saved');
      }, 'Save failed. Check browser storage and try again.');
    },
    onLoad() {
      if (shared) return;
      return storageAction(async () => {
        const {choice} = await openSaveLibrary('load', campaignId);
        if (!choice) return;
        const {info, game:loaded} = choice;
        if (campaignId !== info.campaignId) await saveCurrent(guide.progress);
        else await writingSave.catch(() => {});
        await saveGameState(info.campaignId, loaded.state, loaded.history, loaded.tutorial);
        campaignId = info.campaignId;
        selectedUnitId = openingUnit(loaded.state,loaded.tutorial);
        history = loaded.history;
        syncAll(loaded.state, [], 'load');
        mapView.centerOnHome();
        await resumeGuide(loaded.tutorial);
        hud.showToast('Loaded ' + info.name);
        await showNotices(wartimeSummary(loaded.state));
        await offerTurnBriefing();
        hud.promptDecisions();
      }, 'Could not switch saves. You are still in your campaign.');
    },
    onNewGame() {
      if (shared) {location.reload();return;}
      if (!busy) newCampaign();
    },
  });
  const returnToMainMenu = () => storageAction(async () => {
    if (!shared) await saveCurrent(guide.progress);
    location.reload();
  }, 'Could not save your campaign. Please try again.');
  document.getElementById('btn-main-menu')!.onclick = returnToMainMenu;
  document.getElementById('endgame-main-menu')!.onclick = returnToMainMenu;

  guide = new CampaignGuide(() => state, () => selectedUnitId, show => mapView?.setGuideDestination(show), () => mapView?.guideTileBounds(), () => mapView.locateGuideTile(guide.firstCampaign && state.turn <= 3), () => {
      if (shared) return;
      void storageAction(async () => {
        await saveCurrent(guide.progress);
      }, 'Could not save tutorial preferences. Use Save to try again.');
    }, () => resumeGuide('tour:overview|' + (guide.progress ?? '')));
  document.getElementById('turn-decisions')!.addEventListener('close', () => {
    if (!guide.firstCampaign || state.turn !== 1 || selectedUnitId) return;
    const escort = nextReadyUnit(state,null);
    if (escort) selectUnit(escort.id,escort.pos);
  });
  const minimap = new Minimap((pos) => mapView.panToTile(pos.x, pos.y));
  const { IsoMapView: MapRenderer } = await import('./renderer/IsoMapView.js');
  mapView = await MapRenderer.create(container, state, {
    onRallySelect: rally.toggleUnits,
    onRally: target => rally.send(target),
    onCancelRally: rally.close,
    onViewport: (v) => { minimap.draw(state, v); guide.trackTile(); },
    onHover: (info) => hud.updateHover(info),
    onCombat: (readout, inspecting) => hud.updateCombat(readout, inspecting),
    onMoveModeChange: (active, hasTargets) => { hud.updateMoveMode(active, hasTargets); guide.resetInspection(); },
    onZoomChange: (zoom) => hud.updateZoom(zoom),
    onSelectUnit: selectUnit,
    onOpenCity: (cityId) => hud.openCityModal(cityId),
    onBoardShip: (unitId, shipId) => { dispatch({type:'EMBARK', unitId, shipId}); },
    onMoveUnit: (unitId, path, moveStack, queue = true) => {
      dispatch({ type: 'MOVE_UNIT', unitId, path, moveStack, queue });
    },
    onAttackTile: (attackerId, target, surpriseWarOn) => {
      dispatch({ type: 'ATTACK_TILE', attackerId, target, ...(surpriseWarOn && {surpriseWarOn}) });
    },
  });
  settings.attachMap(mapView, shared ? undefined : () => saveAndResume(async () => location.reload(), true));
  busy = false;
  document.getElementById('start-menu')!.hidden = true;
  container.inert = false;
  hudRoot.hidden = false;
  if (shared) {
    const seat=document.createElement('button');seat.className='hud-btn shared-seat';seat.textContent=shared.label;
    seat.onclick=shared.showRoster;seat.setAttribute('aria-haspopup','dialog');seat.dataset.tip='View campaign seats';
    document.getElementById('btn-history')!.before(seat);
    for (const id of ['btn-load','endgame-load','btn-save']) document.getElementById(id)!.hidden=true;
    document.getElementById('btn-main-menu')!.setAttribute('aria-label','Return to main menu');
  }
  mapView.setSelectedUnit(selectedUnitId);
  hud.setState(state, selectedUnitId);
  hud.setBusy(false);
  hudRoot.inert = false;
  async function saveAndResume(activate: () => Promise<void>, fromSettings = false) {
    const openDialog = document.querySelector(fromSettings ? 'dialog[open]:not(#settings)' : 'dialog[open]');
    if (busy || !state.civs[state.activeCivIndex]?.isHuman || openDialog)
      throw new Error('Finish the current decision, then try again.');
    busy = true;
    hud.setBusy(true);
    hudRoot.inert = true;
    try {
      try {
        await saveCurrent(guide.progress);
        sessionStorage.setItem(resumeKey, JSON.stringify({id:campaignId, unit:selectedUnitId}));
      } catch { throw new Error('Could not save your campaign. Please try again.'); }
      await activate();
    } catch (error) {
      busy = false;
      hudRoot.inert = false;
      hud.setBusy(false);
      try { sessionStorage.removeItem(resumeKey); } catch { /* Storage may be unavailable. */ }
      throw error;
    }
  }
  if (!shared) updates.enterCampaign(saveAndResume);
  container.querySelector('canvas')?.focus({ preventScroll: true });
  await resumeGuide(campaign.tutorial);
  if (campaign.isNew && campaign.tutorial === 'first:')
    document.querySelector<HTMLElement>('#btn-found-city:enabled')?.focus({preventScroll:true});
  if (campaign.isNew && state.scenarioId) showScenarioOpening();
  else {
    await showNotices(wartimeSummary(state));
    await offerTurnBriefing();
    hud.promptDecisions();
  }
  updates.startTurn();
  if (!campaign.autosaveReady)
    hud.showToast(
      'Autosave unavailable. Use Save to try a manual save.',
    );
}

void bootstrap().catch((error) => {
  console.error('Game startup failed', error);
  const message = document.getElementById('start-status')!;
  message.setAttribute('role', 'alert');
  message.textContent =
    'The map could not start. Check that graphics acceleration is enabled and reload.';
});

// Packaged webviews ship their own asset updates with the native application.
const nativeShell =
  '__TAURI_INTERNALS__' in window ||
  (
    window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor?.isNativePlatform?.();
// Keep the portable launcher alive while a game tab is open, including reloads.
const desktopLauncher =
  location.hostname === '127.0.0.1' && location.port === '47931' &&
  new URLSearchParams(location.search).has('desktop');
if (desktopLauncher) {
  const session = new EventSource('/_meridian/session');
  window.addEventListener('pagehide', () => session.close(), { once: true });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
}
if (
  import.meta.env.PROD &&
  !desktopLauncher &&
  !nativeShell &&
  /^https?:$/.test(location.protocol) &&
  'serviceWorker' in navigator
) {
  // A first visit can start playing before the offline worker takes control.
  if (!navigator.serviceWorker.controller) {
    const played = new Set<string>();
    const music = document.querySelector<HTMLAudioElement>('#soundtrack')!;
    const remember = () => played.add(new URL(music.currentSrc).pathname);
    music.addEventListener('playing', remember);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      music.removeEventListener('playing', remember);
      for (const path of played) navigator.serviceWorker.controller?.postMessage({played:path});
    }, {once:true});
  }
  void navigator.serviceWorker.register('/sw.js').then(reg => updates.watch(reg)).catch(() => {
    const status = document.getElementById('hud-toast')!;
    status.textContent = 'Offline installation unavailable. The game is available online.';
    status.classList.remove('hidden');
  });
}
