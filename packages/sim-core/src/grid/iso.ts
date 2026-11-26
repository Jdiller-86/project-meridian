import type { GridCoord } from '../state/types.js';

export const TILE_W = 128;
export const TILE_H = 64;

/**
 * Converts grid coordinates (gx, gy) to 2:1 isometric screen/world coordinates
 * representing the top vertex of the isometric diamond tile.
 */
export function gridToIso(gx: number, gy: number): { sx: number; sy: number } {
  return {
    sx: (gx - gy) * (TILE_W / 2),
    sy: (gx + gy) * (TILE_H / 2),
  };
}

/**
 * Converts 2:1 isometric screen/world coordinates back to integer grid coordinates.
 */
export function isoToGrid(sx: number, sy: number): GridCoord {
  const gx = Math.floor((sx / (TILE_W / 2) + sy / (TILE_H / 2)) / 2);
  const gy = Math.floor((sy / (TILE_H / 2) - sx / (TILE_W / 2)) / 2);
  return { x: gx, y: gy };
}

/**
 * Wraps an x-coordinate cylindrically into [0, width - 1].
 */
export function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

/**
 * Returns the flat array index into `map.tiles` for (x, y) with cylindrical x wrap.
 */
export function getTileIndex(x: number, y: number, width: number): number {
  return y * width + wrapX(x, width);
}

const NEIGHBOR_OFFSETS_8: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/**
 * Returns the 8-directional Chebyshev neighbors of `coord`, wrapping `x` modulo `width`
 * and clamping `y` to [0, height - 1].
 */
export function getNeighbors8(coord: GridCoord, width: number, height: number): GridCoord[] {
  const result: GridCoord[] = [];
  for (const [dx, dy] of NEIGHBOR_OFFSETS_8) {
    const ny = coord.y + dy;
    if (ny < 0 || ny >= height) {
      continue;
    }
    result.push({
      x: wrapX(coord.x + dx, width),
      y: ny,
    });
  }
  return result;
}

/**
 * Computes 8-directional Chebyshev distance between two coordinates on a cylindrical map.
 */
export function chebyshevDistance(a: GridCoord, b: GridCoord, width: number): number {
  const rawDx = Math.abs(wrapX(a.x, width) - wrapX(b.x, width));
  const dx = Math.min(rawDx, width - rawDx);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy);
}
