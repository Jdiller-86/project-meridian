import {
  getTileIndex,
  ROAD_DIRECTIONS,
  wrapX,
  type GameState,
  type GridCoord,
} from '@meridian/sim-core';

// Follow the same cardinal connections and explicit diagonal links as the painted road layer.
export function tradeRoutes(state: GameState): GridCoord[][] {
  const { width, height, tiles } = state.map;
  const cities = new Map(
    Object.values(state.cities).map((city) => [getTileIndex(city.pos.x, city.pos.y, width), city]),
  );
  const routes: GridCoord[][] = [];
  const pairs = new Set<string>();
  for (const [start, city] of cities) {
    if (!tiles[start]!.hasRoad) continue;
    const parent = new Map<number, number>([[start, start]]);
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head]!,
        tile = tiles[i]!;
      const destination = cities.get(i);
      if (i !== start && destination?.ownerCivId === city.ownerCivId) {
        const pair = [start, i].sort((a, b) => a - b).join('/');
        if (!pairs.has(pair)) {
          const route: GridCoord[] = [];
          for (let at = i; at !== start; at = parent.get(at)!) route.push(tiles[at]!);
          route.push(city.pos);
          routes.push(route.reverse());
          pairs.add(pair);
        }
        continue; // A cart reaching this station starts its next leg here.
      }
      for (const [dir, [dx, dy]] of ROAD_DIRECTIONS.entries()) {
        const y = tile.y + dy;
        if (y < 0 || y >= height || (dir % 2 && !((tile.roadLinks ?? 0) & (1 << dir)))) continue;
        const next = getTileIndex(wrapX(tile.x + dx, width), y, width);
        const road = tiles[next]!;
        if (
          !road.hasRoad ||
          parent.has(next) ||
          (road.ownerCivId && road.ownerCivId !== city.ownerCivId)
        )
          continue;
        parent.set(next, i);
        queue.push(next);
      }
    }
  }
  return routes;
}
