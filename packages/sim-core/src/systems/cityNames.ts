import type { GameState } from '../state/types.js';

export function nextCityName(state: GameState, names: readonly string[], fallback: string, number: number): string {
  const used = new Set(Object.values(state.cities).map(city => city.name.trim().toLowerCase()));
  const available = names.find(name => !used.has(name.toLowerCase()));
  if (available) return available;
  while (used.has((fallback + ' ' + number).toLowerCase())) number++;
  return fallback + ' ' + number;
}
