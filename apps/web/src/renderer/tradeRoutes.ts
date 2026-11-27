import {
  getTileIndex,
  ROAD_DIRECTIONS,
  wrapX,
  type GameState,
  type GridCoord,
} from '@meridian/sim-core';

type RoadTile = GameState['map']['tiles'][number];
export function visibleRoadLinks(tile: RoadTile, knownTile: (x: number, y: number) => RoadTile | undefined) {
  let links = 0;
  if (!tile.hasRoad) return links;
  for (const [i, [dx, dy]] of ROAD_DIRECTIONS.entries()) {
    const next = knownTile(tile.x + dx, tile.y + dy);
    if (!next?.hasRoad) continue;
    const a = tile.roadLinks, b = next.roadLinks;
    // Before explicit links were saved, adjacent cardinal road tiles connected.
    if (a === undefined && b === undefined && i % 2) continue;
    if (a !== undefined && !(a & (1 << i))) continue;
    if (b !== undefined && !(b & (1 << ((i + 4) % 8)))) continue;
    links |= 1 << i;
  }
  return links;
}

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
      const links = visibleRoadLinks(tile, (x, y) =>
        y >= 0 && y < height ? tiles[getTileIndex(x, y, width)] : undefined,
      );
      for (const [dir, [dx, dy]] of ROAD_DIRECTIONS.entries()) {
        const y = tile.y + dy;
        if (!(links & (1 << dir))) continue;
        const next = getTileIndex(wrapX(tile.x + dx, width), y, width);
        const road = tiles[next]!;
        if (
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
