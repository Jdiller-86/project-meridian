import { BUILDINGS_BY_ID } from '@meridian/content';

export function projectArt(id: string) {
  return '/assets/city-ledger/projects/' + (BUILDINGS_BY_ID[id]?.program?.venue ?? id) + '.webp';
}

export function programReward(id: string) {
  const program = BUILDINGS_BY_ID[id]?.program;
  return program ? '+' + program.amount + ' ' + program.yield : '';
}
