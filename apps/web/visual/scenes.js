import {
  createInitialGameState,
  getTileIndex,
  getTileVisibility,
  pairKey,
  rebuildBorders,
} from '@meridian/sim-core';
import { CIVS_BY_ID } from '@meridian/content';
import { saveGameState } from '../src/storage/saveStore.ts';

// These saves live only in the audit browser's isolated IndexedDB.
export async function prepareScene(scene) {
  const state = createInitialGameState(2026, 44, 28, 6);
  const human = state.civs.find((c) => c.isHuman);
  const home = Object.values(state.cities).find((c) => c.ownerCivId === human.id);
  const rival = state.civs.find((c) => !c.isHuman && c.templateId !== 'barbarians');
  if (scene === 'unoccupied' || scene === 'plain') state.units = {};
  if (scene === 'actors' || scene === 'plain') {
    for (const tile of state.map.tiles) {
      delete tile.ownerCivId;
      delete tile.ownerCityId;
    }
  }
  if (scene === 'orders') {
    human.gold = 500;
    rival.gold = 500;
    rival.resources = { silk: 2 };
    state.diplomacy[pairKey(human.id, rival.id)] = {
      met: true,
      contested: 0,
      status: 'peace',
      deals: [],
    };
    home.loyalty = 65;
    home.loyaltyLoss = 5;
    home.productionProgress = 5;
    const base = Object.values(state.units).find(
      (u) => u.ownerCivId === human.id && u.typeId === 'warrior',
    );
    const units = ['warrior', 'warrior', 'warrior', 'galley', 'settler'].map((typeId, i) => {
      const pos = { x: home.pos.x + (i === 3 ? 1 : i === 4 ? 4 : 0), y: home.pos.y };
      state.map.tiles[getTileIndex(pos.x, pos.y, state.map.width)].terrain =
        i === 3 ? 'coast' : 'grassland';
      return { ...base, id: 'test-unit-' + i, typeId, pos, cargoUnitIds: [] };
    });
    state.units = Object.fromEntries(units.map((u) => [u.id, u]));
    human.visibleBitset.fill(-1);
    human.exploredBitset.fill(-1);
  }
  if (scene === 'defeat' || scene === 'victory')
    state.winner = { civId: scene === 'defeat' ? rival.id : human.id, victoryType: 'economic' };
  if (scene === 'frontier') {
    home.pos = { x: 0, y: 1 };
    const second = {
      ...home,
      id: 'audit-second',
      name: 'Veii',
      isCapital: false,
      pos: { x: 3, y: 1 },
    };
    const other = Object.values(state.cities).find((c) => c.ownerCivId === rival.id);
    other.pos = { x: state.map.width - 3, y: 1 };
    state.cities = { [home.id]: home, [second.id]: second, [other.id]: other };
    state.units = {};
    for (const tile of state.map.tiles)
      tile.terrain = ['forest', 'mountain', 'hills'][(tile.x + tile.y) % 3];
    human.exploredBitset.fill(-1);
    human.visibleBitset.fill(-1);
    rebuildBorders(state);
  }
  await saveGameState('autosave', state);
  if (!['capital', 'frontier', 'unoccupied'].includes(scene)) return;
  const boundary = [];
  // Walk geographic neighbors; derive the shared side from the two tile centers.
  for (const tile of state.map.tiles) {
    if (
      !tile.ownerCivId ||
      getTileVisibility(human, tile.x, tile.y, state.map.width) === 'UNEXPLORED'
    )
      continue;
    const w = state.map.width;
    const x = ((tile.x - home.pos.x + w * 1.5) % w) - w / 2;
    const y = tile.y - home.pos.y;
    const cx = innerWidth / 2 + (x - y) * 64;
    const cy = innerHeight / 2 + (x + y) * 32;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const neighbor = state.map.tiles[getTileIndex(tile.x + dx, tile.y + dy, w)];
      const sameCity = neighbor?.ownerCityId === tile.ownerCityId;
      const civ = state.civs.find((c) => c.id === tile.ownerCivId);
      const internal = neighbor?.ownerCivId === tile.ownerCivId;
      const shared = neighbor?.ownerCivId && !internal;
      const signX = dx - dy,
        signY = dx + dy;
      for (let step = -9; step <= 9; step++) {
        const t = step / 10;
        const inset = shared ? 1.25 : 0;
        const px = cx + signX * 32 * (1 + t) - (signX * inset) / Math.sqrt(5);
        const py = cy + signY * 16 * (1 - t) - (signY * inset * 2) / Math.sqrt(5);
        if (px < 4 || py < 4 || px >= innerWidth - 4 || py >= innerHeight - 4) continue;
        boundary.push({
          x: px,
          y: py,
          color: internal ? '#efd3a3' : CIVS_BY_ID[civ.templateId].color,
          edge: [tile.x, tile.y, dx, dy].join(','),
          sameCity,
        });
      }
    }
  }
  return boundary;
}
