import { expect, it } from 'vitest';
import { councilBriefing, createInitialGameState } from '../src/index.js';

it('reads the human campaign without changing it or revealing hidden hostiles', () => {
  const s = createInitialGameState(2026, 44, 28, 6);
  const h = s.civs.find((c) => c.isHuman)!;
  const city = Object.values(s.cities).find((c) => c.ownerCivId === h.id)!;
  const hostile = Object.values(s.units).find((u) => u.ownerCivId === 'civ_barbarians')!;
  hostile.pos = { ...city.pos };
  h.visibleBitset.fill(0);
  h.exploredBitset.fill(-1);
  city.productionQueue = [];
  h.activeTechId = null;
  const copy = structuredClone(s);
  const brief = councilBriefing(s);
  expect(brief.military.heading).not.toBe('Watch the approaches');
  expect(brief.trade.action?.destination).toEqual({ cityId: city.id });
  expect(brief.science.action?.label).toBe('Choose research');
  expect(Object.keys(brief)).toEqual(['military', 'science', 'trade', 'foreign', 'attitude']);
  expect(s).toEqual(copy);
  h.visibleBitset.fill(-1);
  city.loyaltyLoss = 3;
  expect(councilBriefing(s).military.action?.destination).toEqual({ cityId: city.id });
  expect(councilBriefing(s).attitude.heading).toBe('A restless city');
});
