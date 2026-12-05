import { describe, expect, it } from 'vitest';
import { aiView, getTileIndex, runAiTurn } from '../src/index.js';
import { established } from './established.js';

describe('fog-honest AI view', () => {
  it('shows a court its own units and only the foreign units in its sight', () => {
    const state = established(2026, 44, 28, 3, 'rome', 'Prince');
    const [court, rival] = state.civs as [typeof state.civs[0], typeof state.civs[0]];
    const theirs = Object.values(state.units).filter(u => u.ownerCivId === rival.id);
    expect(theirs.length).toBeGreaterThan(1);
    const seen = theirs[0]!;
    const hidden = theirs.find(u => u.pos.x !== seen.pos.x || u.pos.y !== seen.pos.y)!;
    const index = (u: typeof seen) => getTileIndex(u.pos.x, u.pos.y, state.map.width);
    court.visibleBitset.fill(0);
    court.visibleBitset[index(seen) >>> 5]! |= 1 << (index(seen) % 32);
    const view = aiView(state, court.id);
    expect(view.units[seen.id]).toBeDefined();
    expect(view.units[hidden.id]).toBeUndefined();
    for (const unit of Object.values(state.units).filter(u => u.ownerCivId === court.id)) expect(view.units[unit.id]).toBe(unit);
    // The real world is untouched.
    expect(state.units[hidden.id]).toBeDefined();
  });

  it('resolves AI orders against the real world and returns it', () => {
    const state = established(2026, 44, 28, 3, 'rome', 'Prince');
    for (const civ of state.civs) civ.isHuman = false;
    state.activeCivIndex = 0;
    const court = state.civs[0]!;
    court.visibleBitset.fill(0);
    const result = runAiTurn(state);
    // Hidden units the court never saw still exist after its turn.
    const foreign = Object.values(state.units).filter(u => u.ownerCivId !== court.id).map(u => u.id);
    for (const id of foreign) expect(result.nextState.units[id]).toBeDefined();
  });
});
