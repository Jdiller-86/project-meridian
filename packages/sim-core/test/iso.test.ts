import { describe, expect, it } from 'vitest';
import {
  TILE_H,
  chebyshevDistance,
  getNeighbors8,
  gridToIso,
  isoToGrid,
  wrapX,
} from '../src/grid/iso.js';

describe('2:1 isometric square-grid helpers', () => {
  it('round-trips gridToIso -> isoToGrid at tile centers', () => {
    const coords = [
      { x: 0, y: 0 },
      { x: 15, y: 10 },
      { x: 31, y: 21 },
      { x: -5, y: 8 },
      { x: 64, y: 0 },
    ];

    for (const c of coords) {
      const { sx, sy } = gridToIso(c.x, c.y);
      // Tile center is at (sx, sy + TILE_H / 2)
      const picked = isoToGrid(sx, sy + TILE_H / 2);
      expect(picked).toEqual(c);
    }
  });

  it('wraps x cylindrically into [0, width - 1]', () => {
    expect(wrapX(0, 32)).toBe(0);
    expect(wrapX(31, 32)).toBe(31);
    expect(wrapX(32, 32)).toBe(0);
    expect(wrapX(-1, 32)).toBe(31);
    expect(wrapX(-32, 32)).toBe(0);
    expect(wrapX(67, 32)).toBe(3);
  });

  it('computes 8-directional neighbors with East-West wrap and polar clamping', () => {
    const seamNeighbors = getNeighbors8({ x: 0, y: 10 }, 32, 22);
    expect(seamNeighbors).toHaveLength(8);
    expect(seamNeighbors).toContainEqual({ x: 31, y: 10 });
    expect(seamNeighbors).toContainEqual({ x: 31, y: 9 });
    expect(seamNeighbors).toContainEqual({ x: 31, y: 11 });

    const northEdge = getNeighbors8({ x: 5, y: 0 }, 32, 22);
    expect(northEdge).toHaveLength(5);
    expect(northEdge.every((n) => n.y >= 0)).toBe(true);

    const southEdge = getNeighbors8({ x: 5, y: 21 }, 32, 22);
    expect(southEdge).toHaveLength(5);
    expect(southEdge.every((n) => n.y <= 21)).toBe(true);
  });

  it('computes Chebyshev distance across the cylindrical wrap seam', () => {
    expect(chebyshevDistance({ x: 0, y: 10 }, { x: 31, y: 10 }, 32)).toBe(1);
    expect(chebyshevDistance({ x: 1, y: 8 }, { x: 30, y: 11 }, 32)).toBe(3);
  });
});
