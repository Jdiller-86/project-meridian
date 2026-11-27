import type { GameState, Unit } from '@meridian/sim-core';

export function awaitsOrders(unit: Unit | undefined) {
  return !!unit && unit.movesLeft > 0 && !unit.fortified && !unit.transportId;
}

export function nextReadyUnit(state: GameState, afterId: string | null, order = Object.keys(state.units)) {
  const player = state.civs[state.activeCivIndex];
  if (!player?.isHuman || state.winner) return;
  const start = afterId ? order.indexOf(afterId) + 1 : 0;
  for (let i = 0; i < order.length; i++) {
    const unit = state.units[order[(start + i) % order.length]!];
    if (unit?.ownerCivId === player.id && awaitsOrders(unit)) return unit;
  }
}
