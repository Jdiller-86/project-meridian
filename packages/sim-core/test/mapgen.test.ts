import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands/applyCommand.js';
import { getTileIndex } from '../src/grid/iso.js';
import { createInitialGameState } from '../src/systems/mapgen.js';

describe('Ancient Era mapgen & applyCommand', () => {
  it('generates deterministic 32x22 worlds for the same seed', () => {
    const stateA = createInitialGameState(2026);
    const stateB = createInitialGameState(2026);

    expect(stateA.map.width).toBe(32);
    expect(stateA.map.height).toBe(22);
    expect(stateA.map.tiles).toHaveLength(32 * 22);
    expect(stateA).toEqual(stateB);
  });

  it('places Rome capital and Warrior on valid passable land tiles', () => {
    const state = createInitialGameState(2026);
    const city = state.cities['city_rome_1']!;
    const warrior = state.units['unit_rome_warrior_1']!;

    expect(city).toBeDefined();
    expect(warrior).toBeDefined();

    const cityTile = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
    const warriorTile = state.map.tiles[getTileIndex(warrior.pos.x, warrior.pos.y, state.map.width)]!;

    expect(['ocean', 'coast', 'mountain']).not.toContain(cityTile.terrain);
    expect(['ocean', 'coast', 'mountain']).not.toContain(warriorTile.terrain);
  });

  it('applies commands without mutating input state', () => {
    const initial = createInitialGameState(2026);
    const res1 = applyCommand(initial, { type: 'SET_SCIENCE_RATE', civId: 'civ_rome', rate: 0.9 });

    expect(initial.civs[0]!.scienceRate).toBe(0.7);
    expect(res1.nextState.civs[0]!.scienceRate).toBe(0.9);
    expect(res1.events[0]).toEqual({ type: 'SCIENCE_RATE_SET', civId: 'civ_rome', rate: 0.9 });

    const res2 = applyCommand(res1.nextState, { type: 'END_TURN', civId: 'civ_rome' });
    expect(res2.nextState.activeCivIndex).toBe(1);
    expect(res2.nextState.turn).toBe(1);

    const res3 = applyCommand(res2.nextState, { type: 'END_TURN', civId: 'civ_egypt' });
    expect(res3.nextState.activeCivIndex).toBe(2);
    expect(res3.nextState.turn).toBe(1);

    const res4 = applyCommand(res3.nextState, { type: 'END_TURN', civId: 'civ_barbarians' });
    expect(res4.nextState.activeCivIndex).toBe(0);
    expect(res4.nextState.turn).toBe(2);
  });
});
