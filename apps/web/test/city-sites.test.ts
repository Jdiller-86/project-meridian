import { describe, expect, it } from 'vitest';
import type { SiteSurvey } from '@meridian/sim-core';
import { resourceUse, siteReasons, suggestedSites } from '../src/ui/settlementSurvey.js';

const site = (x: number, score: number, extra: Partial<SiteSurvey> = {}): SiteSurvey => ({
  pos: { x, y: 10 }, score, distance: Math.abs(x - 10), feeding: 5, bonuses: [], luxuries: [], strategics: [], newResources: [],
  river: false, coast: false, shared: 0, unexplored: 0, danger: false, ...extra,
});

describe('city site suggestions', () => {
  it('offers up to three distinct sites, best first, and never one that cannot feed its citizens', () => {
    const picks = suggestedSites([site(10, 30), site(11, 29), site(14, 25), site(20, 24, { feeding: 1 }), site(18, 20), site(24, 10)], 60);
    expect(picks.map(p => p.pos.x)).toEqual([10, 14, 18]);
    expect(suggestedSites([site(10, -4)], 60)).toEqual([]);
  });

  it('explains a site in plain terms', () => {
    expect(siteReasons(site(13, 30, { river: true, newResources: ['silk'], luxuries: ['silk'], bonuses: ['wheat'], shared: 2 }), 1))
      .toBe('Suggested city site 1 · 5 plots that feed a citizen · river · first Silk (+1 happiness cap in every city) · Wheat · shares 2 plots with nearby cities · 3 tiles away');
    expect(siteReasons(site(10, 5, { feeding: 3, unexplored: 4, danger: true }), 2))
      .toBe('Suggested city site 2 · only 3 plots that feed a citizen · 4 plots unexplored · hostile units or a camp nearby · settle here');
  });

  it('says what a resource is for', () => {
    expect(resourceUse('iron')).toMatch(/^needed for .*Swordsman/);
    expect(resourceUse('gems')).toBe('+1 happiness cap in every city');
    expect(resourceUse('wheat')).toBe('+2 food when worked');
  });
});
