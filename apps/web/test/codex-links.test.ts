import { expect, it } from 'vitest';
import { codexMentions } from '../src/ui/codexLinks.js';

it('resolves whole names, plurals and overlapping terms without matching inside a word', () => {
  const text = 'Iron Working reveals iron. Horsemen, archers and Legions cross the plains north of Florence.';
  expect([...codexMentions(text)].map(m => [m.label, m.key])).toEqual([
    ['Iron Working', 'techs/iron_working'], ['iron', 'resources/iron'], ['Horsemen', 'units/horseman'],
    ['archers', 'units/archer'], ['Legions', 'units/swordsman'], ['plains', 'terrain/plains'],
  ]);
});

it('distinguishes like-named research and rewards in saved discovery reports', () => {
  expect([...codexMentions('University discovered. Unlocks University.')].map(m => m.key))
    .toEqual(['techs/university', 'buildings/university']);
  expect([...codexMentions('Monarchy established')][0]?.key).toBe('techs/monarchy');
  expect([...codexMentions('Monarchy researched. Adopt Monarchy.')].map(m => m.key))
    .toEqual(['techs/monarchy', 'unlocks/monarchy']);
  expect([...codexMentions('Leads to Engineering and University.')].at(-1)?.key).toBe('techs/university');
});
