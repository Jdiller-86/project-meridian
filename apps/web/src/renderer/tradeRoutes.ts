import {
  ROAD_DIRECTIONS, roadConnected,
  type GameState,
} from '@meridian/sim-core';

type RoadTile = GameState['map']['tiles'][number];
export function visibleRoadLinks(tile: RoadTile, knownTile: (x: number, y: number) => RoadTile | undefined) {
  let links = 0;
  if (!tile.hasRoad) return links;
  for (const [i, [dx, dy]] of ROAD_DIRECTIONS.entries()) {
    const next = knownTile(tile.x + dx, tile.y + dy);
    if (next && roadConnected(tile,next,i)) links |= 1 << i;
  }
  return links;
}
