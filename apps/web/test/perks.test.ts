import { describe, expect, it } from 'vitest';
import { BALANCE, GOVERNMENTS, GOVERNMENTS_BY_ID } from '@meridian/content';
import { achievementText, governmentLine, perkBenefits, perkSummary } from '../src/ui/perks.js';

describe('government perk text', () => {
  it('describes each perk from its data', () => {
    const merchant = GOVERNMENTS_BY_ID.merchant_league!.perk!;
    expect(perkBenefits(merchant)).toEqual(['+' + merchant.goldPercent + '% gold from trade in every city', 'Market and Bank cost 25% less']);
    expect(perkBenefits(GOVERNMENTS_BY_ID.court_of_patrons!.perk!, 'culture')).toEqual(['+1 more culture in cities of ' + BALANCE.governments.tallPopulation + '+ population', 'The Festival of Arts rests 2 fewer turns between performances']);
    expect(perkSummary(GOVERNMENTS_BY_ID.monarchy!.perk!)).toBe('Suits a Domination victory: Units cost 10% less production.');
    for (const g of GOVERNMENTS) if (g.perk) expect(perkBenefits(g.perk).length).toBeGreaterThan(0);
  });

  it('names the government that speeds the path on the Victory screen', () => {
    expect(governmentLine({ unlockedTechs: [] }, 'economic')).toBe('Government · Research Monarchy to unlock Merchant League, which speeds this path.');
    expect(governmentLine({ unlockedTechs: ['monarchy'] }, 'economic')).toMatch(/^Government · Merchant League would speed this path: \+\d+% gold/);
    expect(governmentLine({ unlockedTechs: ['monarchy', 'democracy'], governmentId: 'customs_union' }, 'economic'))
      .toMatch(/^Government · Customs Union speeds this path: /);
    expect(governmentLine({ unlockedTechs: ['monarchy'], governmentId: 'merchant_league' }, 'cultural'))
      .toBe('Government · Court of Patrons would speed this path: +1 more culture in cities of ' + BALANCE.governments.tallPopulation + '+ population; The Festival of Arts rests 2 fewer turns between performances.');
  });

  it('states what each achievement asks for', () => {
    expect(BALANCE.culture.achievements.map(achievementText)).toEqual([
      'Hold ' + BALANCE.culture.achievements[0]!.count + ' wonders in one city', 'Hold the Festival of Arts 5 times', 'Build a Temple in 5 cities', 'Build a Broadcast Tower in 3 cities']);
  });
});
