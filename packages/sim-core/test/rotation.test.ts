import { expect, it } from 'vitest';
import { rotatedRoster } from '../bench/rotation.js';
import { createInitialGameState } from '../src/index.js';

it('gives every civilization each starting position once per six-game cycle', () => {
  const seats = ['rome', 'egypt', 'greece', 'mongolia', 'england', 'america'];
  const playerSeats = new Set<number>();
  for (let game = 0; game < 36; game++) {
    const { player, aiRivals, playerSeat } = rotatedRoster(seats, game, 6);
    const state = createInitialGameState(2026 + game, 32, 22, 6, player, 'Prince', undefined, [], aiRivals, playerSeat);
    const roster = state.civs.filter(c => c.templateId !== 'barbarians');
    expect(roster.map(c => c.templateId)).toEqual(seats.map((_, i) => seats[(game + i) % seats.length]));
    expect(roster[playerSeat]?.isHuman).toBe(true);
    playerSeats.add(playerSeat);
  }
  expect(playerSeats.size).toBe(6);
});

it('wraps a partial roster at the end of the civilization list', () => {
  expect(rotatedRoster(['rome', 'egypt', 'greece', 'mongolia', 'england', 'america'], 5, 4))
    .toEqual({player: 'america', playerSeat: 0, aiRivals: ['rome', 'egypt', 'greece']});
});
