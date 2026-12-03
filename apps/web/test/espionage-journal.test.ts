import { expect, it } from 'vitest';
import { getTileIndex, pairKey, setBit, spyPreview } from '@meridian/sim-core';
import { startMatch, submitTurn } from '../src/sharedMatch.js';

it.each([false,true])('delivers the right intelligence report to each seat (Courthouse %s)', defended => {
  const nations = ['rome','greece','egypt'];
  let match = startMatch(2026, nations);
  for (const [seat,nation] of nations.entries())
    match = submitTurn(match, seat, [{type:'FOUND_CITY',settlerId:'unit_' + nation + '_settler_1'}]);
  const state = match.state, [actor,rival] = state.civs;
  const city = Object.values(state.cities).find(c => c.ownerCivId === rival!.id)!;
  const order = { type: 'SPY_MISSION' as const, civId: actor!.id, rivalId: rival!.id, cityId: city.id, mission: 'payroll' as const };
  state.diplomacy[pairKey(actor!.id,rival!.id)] = { status: 'peace', met: true, deals: [], contested: 0 };
  actor!.unlockedTechs.push('writing'); actor!.gold = 50; rival!.gold = 200;
  city.seenBy = [actor!.id,rival!.id];
  setBit(actor!.exploredBitset,getTileIndex(city.pos.x,city.pos.y,state.map.width));
  if (defended) city.buildings.push('courthouse');
  state.rngState = 1;
  const quoted = spyPreview(state, order).amount; // a share of the city's income, not the treasury
  const { journals, recapCounts } = submitTurn(match, 0, [order]);
  const reports = journals.map(j => j.find(row => row.title === (defended ? 'Spy captured' : 'Espionage report')));
  expect(reports[0]?.body).toContain(defended ? 'caught' : 'Recovered ' + quoted + ' gold');
  expect(reports[1]?.body).toContain(defended ? 'Rome' : quoted + ' gold went missing');
  expect(reports[1]?.civIds?.includes(actor!.id)).toBe(defended);
  expect(reports[2]).toBeUndefined();
  const recaps = journals.map((journal,i) => recapCounts?.[i] ? journal.slice(-recapCounts[i]!) : []);
  expect(recaps[0]).not.toContain(reports[0]); // The actor saw their own order before handoff.
  expect(recaps[1]).toContain(reports[1]);
  expect(recaps[2].some(entry => /Spy captured|Espionage report/.test(entry.title))).toBe(false);
});
