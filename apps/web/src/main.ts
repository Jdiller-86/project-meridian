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

  let state: GameState = (await loadGameState('autosave')) ?? createInitialGameState(2026, 44, 28, 6);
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
    if (selectedUnitId && !state.units[selectedUnitId]) {
      selectedUnitId = null;
    }
    mapView.setSelectedUnit(selectedUnitId);
    mapView.setState(state, events);
    hud.setState(state, selectedUnitId, events);
  };

  const dispatch = (cmd: GameCommand) => {
    if (busy) return;
    const res = applyCommand(state, cmd);
    syncAll(res.nextState, res.events);
  };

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
        const human = state.civs.find((c) => c.isHuman)!;
        const end = applyCommand(state, { type: 'END_TURN', civId: human.id });
        syncAll(end.nextState, end.events);
        while (!state.civs[state.activeCivIndex]!.isHuman) {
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
        await saveGameState('autosave', state);
      } finally {
        busy = false;
        button.disabled = false;
        status.textContent = '';
      }
    },
    onSave() {
      if (busy) return;
      void saveGameState('manual', state).then(() => hud.showToast('Game saved to IndexedDB'));
    },
    onLoad() {
      if (busy) return;
      void loadGameState('manual').then((loaded) => {
        if (busy) return;
        if (loaded) {
          selectedUnitId = null;
          mapView.setSelectedUnit(null);
          syncAll(loaded);
          hud.showToast('Loaded manual save');
        } else {
          hud.showToast('No manual save found');
        }
      });
    },
    onNewGame() {
      if (busy) return;
      selectedUnitId = null;
      const fresh = createInitialGameState(2026, 44, 28, 6);
      mapView.setSelectedUnit(null);
      syncAll(fresh);
      void saveGameState('autosave', fresh);
      hud.showToast('Started new Ancient Era game');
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
}

void bootstrap();
