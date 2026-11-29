import { expect, it } from 'vitest';
import { campaignDate, campaignYear } from '../src/ui/campaignYear.js';

it('dates a scenario from its own opening while retaining its turn number', () => {
  expect(campaignDate({turn:1,scenarioId:'railway'})).toBe('1860 CE');
  expect(campaignDate({turn:10,scenarioId:'flight'},1)).toBe('1960 CE');
  expect(campaignDate({turn:3,scenarioId:'shrines'})).toBe('1880 BCE');
});

it('dates the opening, the transition to CE and continued campaigns on one calendar', () => {
  expect([1, 2, 40, 41, 42, 61, 81, 101, 117, 141, 142, 648].map(campaignYear)).toEqual([
    '4000 BCE', '3900 BCE', '100 BCE', '1 CE', '50 CE', '1000 CE', '1500 CE',
    '1800 CE', '1880 CE', '2000 CE', '2001 CE', '2507 CE',
  ]);
});
