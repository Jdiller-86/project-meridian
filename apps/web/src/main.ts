import './style.css';
import { CIVS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  applyCommand,
  createInitialGameState,
  getTileVisibility,
  runAiTurn,
  type CommandResult,
  type GridCoord,
  type GameCommand,
  type GameState,
  type SimEvent,
} from '@meridian/sim-core';
import { IsoMapView } from './renderer/IsoMapView.js';
import { loadGameState, saveGameState } from './storage/saveStore.js';
import { HudController } from './ui/HudController.js';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Missing #app container');

  let autosaveFailed = false;
  const saved = await loadGameState('autosave').catch(() => {
    autosaveFailed = true;
    return null;
  });
  let state: GameState = saved ?? createInitialGameState(2026, 44, 28, 6);
  const hudRoot = document.getElementById('hud')!;
  let selectedUnitId: string | null = null;

  let busy = false;
  let mapView: IsoMapView;
  let hud: HudController;

  const syncAll = (nextState: GameState, events: SimEvent[] = []) => {
    state = nextState;
    for (const ev of events) {
      if (ev.type === 'ARMY_FORMED' && state.units[ev.armyId]?.ownerCivId === 'civ_rome') {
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
  };

  const dispatch = (cmd: GameCommand) => {
    if (busy) return;
    const res = applyCommand(state, cmd);
    syncAll(res.nextState, res.events);
  };

  async function storageAction(action: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    hudRoot.inert = true;
    try {
      await action();
    } catch {
      hud.showToast(failure);
    } finally {
      busy = false;
      hudRoot.inert = false;
    }
  }

  hud = new HudController(state, {
    dispatch,
    onSelectUnit(unitId, centerPos) {
      selectedUnitId = unitId;
      mapView.setSelectedUnit(unitId);
      if (centerPos) mapView.centerOnCoord(centerPos);
      hud.setState(state, selectedUnitId);
    },
    onToggleMove: () => mapView.toggleMoveMode(),
    async onEndTurn() {
      if (busy) return;
      busy = true;
      const button = document.querySelector<HTMLButtonElement>('#btn-end-turn')!;
      const status = document.getElementById('ai-status')!;
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      try {
        button.disabled = true;
        status.textContent = 'AI Turns…';
        hudRoot.setAttribute('aria-busy', 'true');
        const human = state.civs.find((c) => c.isHuman)!;
        const end = applyCommand(state, { type: 'END_TURN', civId: human.id });
        syncAll(end.nextState, end.events);
        while (!state.winner && !state.civs[state.activeCivIndex]!.isHuman) {
          await wait(20);
          const active = state.civs[state.activeCivIndex]!;
          const name = CIVS_BY_ID[active.templateId]?.name ?? 'Barbarians';
          status.textContent = 'AI Turns… ' + name;
          const steps: CommandResult[] = [];
          const result = runAiTurn(state, (step) => steps.push(step));
          for (const step of steps) {
            const observer = step.nextState.civs.find((c) => c.isHuman)!;
            const visible = (p: GridCoord) =>
              getTileVisibility(observer, p.x, p.y, state.map.width) === 'VISIBLE';
            const shown = step.events.filter((e) => {
              switch (e.type) {
                case 'GLOBAL_ALERT':
                case 'VICTORY':
                  return true;
                case 'UNIT_MOVED':
                  return visible(e.to) && visible(e.from);
                case 'COMBAT_RESOLVED':
                  return visible(e.target);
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
                default:
                  return false;
              }
            });
            if (shown.length) {
              const movement = shown.find((e) => e.type === 'UNIT_MOVED');
              const unit = movement && step.nextState.units[movement.unitId];
              if (unit)
                status.textContent =
                  'AI Turns… ' + name + ' · ' + UNITS_BY_ID[unit.typeId]!.name + ' moves';
              syncAll(step.nextState, shown);
              await wait(shown.some((e) => e.type === 'COMBAT_RESOLVED') ? 360 : 230);
            }
          }
          syncAll(result.nextState);
        }
        if (!autosaveFailed)
          await saveGameState('autosave', state).catch(() =>
            hud.showToast('Autosave failed. Use Save to try a manual save.'),
          );
      } finally {
        busy = false;
        button.disabled = Boolean(state.winner);
        hudRoot.removeAttribute('aria-busy');
        status.textContent = '';
      }
    },
    onSave() {
      return storageAction(async () => {
        await saveGameState('manual', state);
        hud.showToast('Game saved');
      }, 'Save failed. Check browser storage and try again.');
    },
    onLoad() {
      return storageAction(async () => {
        const loaded = await loadGameState('manual');
        if (!loaded) {
          hud.showToast('No manual save found');
          return;
        }
        selectedUnitId = null;
        syncAll(loaded);
        document.querySelector<HTMLButtonElement>('#btn-end-turn')!.disabled = Boolean(
          state.winner,
        );
        mapView.centerOnHome();
        hud.showToast('Loaded manual save');
      }, 'Could not read the manual save.');
    },
    onNewGame() {
      if (busy || !window.confirm('Start a new game and replace the autosave?')) return;
      return storageAction(async () => {
        selectedUnitId = null;
        syncAll(createInitialGameState(2026, 44, 28, 6));
        document.querySelector<HTMLButtonElement>('#btn-end-turn')!.disabled = Boolean(
          state.winner,
        );
        mapView.centerOnHome();
        await saveGameState('autosave', state);
        autosaveFailed = false;
        hud.showToast('New game started');
      }, 'New game started. Autosave failed.');
    },
  });

  mapView = await IsoMapView.create(container, state, {
    onHover: (info) => hud.updateHover(info),
    onMoveModeChange: (active) => hud.updateMoveMode(active),
    onZoomChange: (zoom) => hud.updateZoom(zoom),
    onSelectUnit: (unitId) => {
      selectedUnitId = unitId;
      mapView.setSelectedUnit(unitId);
      hud.setState(state, selectedUnitId);
    },
    onOpenCity: (cityId) => hud.openCityModal(cityId),
    onMoveUnit: (unitId, path) => {
      dispatch({ type: 'MOVE_UNIT', unitId, path, moveStack: hud.moveStack });
    },
    onAttackTile: (attackerId, target) => {
      dispatch({ type: 'ATTACK_TILE', attackerId, target });
    },
  });
  hudRoot.inert = false;
  if (autosaveFailed)
    hud.showToast(
      'Autosave unavailable. Use Load for a manual save, or New to restart autosaving.',
    );
}

void bootstrap().catch((error) => {
  console.error('Game startup failed', error);
  const message = document.createElement('p');
  message.setAttribute('role', 'alert');
  message.className = 'startup-error';
  message.textContent =
    'The map could not start. Check that graphics acceleration is enabled and reload.';
  document.getElementById('app')!.replaceChildren(message);
});
