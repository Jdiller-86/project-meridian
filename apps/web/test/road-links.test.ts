import { expect, it } from 'vitest';
import { createInitialGameState } from '@meridian/sim-core';
import { visibleRoadLinks } from '../src/renderer/tradeRoutes.js';

it('draws only surveyed, reciprocal links and preserves cardinal paths in legacy saves', () => {
  const { map } = createInitialGameState(2026, 28, 28, 2);
  const at = (x: number, y: number) => map.tiles[y * map.width + x]!;
  const tile = at(5, 5), east = at(6, 5), south = at(5, 6), diagonal = at(6, 6);
  for (const t of map.tiles) t.hasRoad = false;
  for (const t of [tile, east, south, diagonal]) t.hasRoad = true;
  tile.roadLinks = 3;
  east.roadLinks = 16;
  south.roadLinks = 0;
  diagonal.roadLinks = 32;
  expect(visibleRoadLinks(tile, at)).toBe(3);
  expect(visibleRoadLinks(tile, (x, y) => x === 6 && y === 6 ? undefined : at(x, y))).toBe(1);
  east.roadLinks = 4;
  expect(visibleRoadLinks(tile, at)).toBe(2);
  for (const t of [tile, east, south, diagonal]) delete t.roadLinks;
  expect(visibleRoadLinks(tile, at)).toBe(5);
});
