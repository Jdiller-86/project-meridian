import { describe, expect, it } from 'vitest';
import { rotatedRoster } from '../bench/rotation.js';

const seats = ['rome', 'egypt', 'greece', 'mongolia', 'england', 'america'];

describe('benchmark rotation', () => {
  it('moves the player through every seat while keeping one of each rival', () => {
    const players = new Set<string>();
    for (let game = 0; game < 6; game++) {
      const { offset, player, aiRivals } = rotatedRoster(seats, game, 6);
      players.add(player);
      expect(offset).toBe(game);
      expect(player).toBe(seats[game]);
      expect(aiRivals).toHaveLength(5);
      expect(new Set([player, ...aiRivals])).toEqual(new Set(seats));
    }
    expect(players).toEqual(new Set(seats));
  });

  it('wraps around and leaves out any roster slots beyond civCount', () => {
    const first = rotatedRoster(seats, 0, 4);
    expect(first.player).toBe('rome');
    expect(first.aiRivals).toEqual(['egypt', 'greece', 'mongolia']);

    const wrapped = rotatedRoster(seats, 6, 4);
    expect(wrapped.offset).toBe(0);
    expect(wrapped.player).toBe('rome');
  });
});
