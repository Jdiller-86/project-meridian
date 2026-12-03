import { getTileIndex } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { Tile } from '../state/types.js';

// riverEdges bits, in grid directions: N (y-1), E (x+1), S (y+1), W (x-1).
export const RIVER_EDGES = [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]] as const;

const isWater = (tile: Tile) => tile.terrain === 'ocean' || tile.terrain === 'coast';

/**
 * Run rivers from inland high ground down to the sea. Rivers take their own seeded
 * stream so adding them leaves the rest of the generated map unchanged.
 */
export function carveRivers(tiles: Tile[], width: number, height: number, seed: number): void {
  const rng = { rngState: (seed ^ 0x52495645) | 0 };
  const at = (x: number, y: number) =>
    y < 0 || y >= height ? undefined : tiles[getTileIndex(x, y, width)];

  // Distance to the sea along open land. Every finite tile has a downhill path out.
  const distance = new Array<number>(tiles.length).fill(Infinity);
  let frontier = tiles.filter(isWater);
  for (const tile of frontier) distance[getTileIndex(tile.x, tile.y, width)] = 0;
  for (let d = 1; frontier.length; d++) {
    const next: Tile[] = [];
    for (const tile of frontier) {
      for (const [dx, dy] of RIVER_EDGES) {
        const n = at(tile.x + dx, tile.y + dy);
        if (!n || n.terrain === 'mountain') continue;
        const i = getTileIndex(n.x, n.y, width);
        if (distance[i] !== Infinity) continue;
        distance[i] = d;
        next.push(n);
      }
    }
    frontier = next;
  }

  const land = tiles.filter(t => !isWater(t)).length;
  const wanted = Math.max(2, Math.round(land / 50));
  const highGround = (tile: Tile) => tile.terrain === 'hills' ||
    RIVER_EDGES.some(([dx, dy]) => at(tile.x + dx, tile.y + dy)?.terrain === 'mountain');
  const inland = tiles.filter(t => !isWater(t) && t.terrain !== 'mountain' &&
    t.y >= 2 && t.y < height - 2 && distance[getTileIndex(t.x, t.y, width)]! >= 3);
  // Springs rise in the hills where there are any; otherwise from the deepest interior.
  const springs = inland.filter(highGround);
  const sources = springs.length >= wanted ? springs : inland;
  const link = (a: Tile, b: Tile) => {
    for (const [dx, dy, bit] of RIVER_EDGES) {
      if (at(a.x + dx, a.y + dy) === b) a.riverEdges |= bit;
      if (at(b.x + dx, b.y + dy) === a) b.riverEdges |= bit;
    }
  };

  for (let made = 0; made < wanted && sources.length; ) {
    const source = sources.splice(Math.floor(nextRandom(rng) * sources.length), 1)[0]!;
    if (source.hasRiver || tiles.some(t => t.hasRiver &&
      Math.abs(t.y - source.y) < 3 && Math.min(Math.abs(t.x - source.x), width - Math.abs(t.x - source.x)) < 3)) continue;
    made++;
    let tile = source;
    tile.hasRiver = true;
    for (;;) {
      const here = distance[getTileIndex(tile.x, tile.y, width)]!;
      const sea = RIVER_EDGES.map(([dx, dy]) => at(tile.x + dx, tile.y + dy)).filter(n => n && isWater(n)) as Tile[];
      if (sea.length) {
        // The mouth opens onto one water edge.
        const mouth = sea[Math.floor(nextRandom(rng) * sea.length)]!;
        const bit = RIVER_EDGES.find(([dx, dy]) => at(tile.x + dx, tile.y + dy) === mouth)![2];
        tile.riverEdges |= bit;
        break;
      }
      const downhill = RIVER_EDGES.map(([dx, dy]) => at(tile.x + dx, tile.y + dy))
        .filter((n): n is Tile => !!n && distance[getTileIndex(n.x, n.y, width)] === here - 1);
      const next = downhill[Math.floor(nextRandom(rng) * downhill.length)]!;
      link(tile, next);
      if (next.hasRiver) break; // a tributary joins the main stream
      next.hasRiver = true;
      tile = next;
    }
  }
}
