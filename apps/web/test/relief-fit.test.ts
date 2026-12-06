import { describe, expect, it } from 'vitest';
import { TILE_H, TILE_W } from '@meridian/sim-core';
import { fitRelief, RELIEF_FOOTPRINT } from '../src/renderer/IsoMapView.js';

// The furthest a painting's footprint reaches, as a share of the tile's diamond.
const extent = (scale: number, x: number, y: number) => Math.abs(x) / (TILE_W / 2) + Math.abs(y) / (TILE_H / 2) + scale * RELIEF_FOOTPRINT;

describe('relief placement', () => {
  it('keeps every shifted hill, mountain or forest inside its own tile', () => {
    // The river-bank shifts (±16/±29, ±16) and site clearings used to push art half a tile past the edge.
    for (const scale of [.57, .62, .66, .72, .78, .8, .83, 1])
      for (const [x, y] of [[29, 16], [-29, -16], [16, -16], [-16, 16], [-12, -8], [40, -13], [0, 0]] as const) {
        const fit = fitRelief(scale, x, y);
        expect(extent(scale, fit.x, fit.y)).toBeLessThanOrEqual(1 + 1e-9);
        // It still leans the same way, toward the open bank.
        if (x) expect(Math.sign(fit.x)).toBe(Math.sign(x));
      }
  });

  it('leaves a placement that already fits unchanged', () => {
    expect(fitRelief(.62, 4, 2)).toEqual({ x: 4, y: 2 });
  });
});
