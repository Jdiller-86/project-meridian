import {
  ROAD_DIRECTIONS,
  type GameState,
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
