import { describe, it, expect } from 'vitest';
import { CIV_LIST } from '@meridian/content';
import { createInitialGameState, restoreGameState, applyCommand } from '../src/index.js';

describe('campaign settings', () => {
  it.each(CIV_LIST.map((c) => c.id))('starts and restores a playable %s campaign', (player) => {
    const state = createInitialGameState(0, 32, 22, 4, player, 'Emperor');
    expect(state.civs.filter((c) => c.isHuman)).toEqual([state.civs[0]]);
    expect(state.civs[0]?.templateId).toBe(player);
    expect(state.civs).toHaveLength(5);
    expect(state.civs[0]?.gold).toBe(25);
    expect(state.civs[1]?.gold).toBe(75);
    const restored = restoreGameState(JSON.parse(JSON.stringify(state)));
    expect(restored).toEqual(createInitialGameState(0, 32, 22, 4, player, 'Emperor'));
    const result = applyCommand(restored, { type: 'END_TURN', civId: state.civs[0]!.id });
    expect(result.nextState.activeCivIndex).toBe(1);
  });
  it('keeps Prince as the default and grants the Chieftain treasury to the player', () => {
    expect(createInitialGameState(4).civs[0]!.gold).toBe(25);
    expect(createInitialGameState(4, 56, 36, 6, 'egypt', 'Chieftain').civs[0]!.gold).toBe(75);
  });
});
