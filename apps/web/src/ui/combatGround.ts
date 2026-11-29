import { POSITION_DEFENSE, TERRAIN_BY_ID } from '@meridian/content';
import type { CombatTerrain } from '@meridian/sim-core';

export function combatGround(terrain: CombatTerrain | null) {
  if (!terrain) return {name:'Unopposed capture', effect:'Terrain does not affect capture.', summary:'Unopposed capture.'};
  const name = TERRAIN_BY_ID[terrain.id]!.name;
  const bonuses = [];
  if (terrain.attackBonus) bonuses.push('Attacker +' + Math.round(terrain.attackBonus * 100) + '% strength');
  if (terrain.otherDefense?.length) {
    const sources = terrain.defenseBonus ? [{label:name, value:terrain.defenseBonus}, ...terrain.otherDefense] : terrain.otherDefense;
    const total = Math.round(sources.reduce((sum, item) => sum + item.value, 0) * 100);
    bonuses.push('Defense +' + total + '%' + (total === POSITION_DEFENSE.maximumPercent ? ' (maximum)' : ''));
    bonuses.push(...sources.map(item => item.label + ' +' + Math.round(item.value * 100) + '%'));
  } else if (terrain.defenseBonus) bonuses.push('Defender +' + Math.round(terrain.defenseBonus * 100) + '% strength');
  const effect = bonuses.join(' · ') || 'No terrain bonus';
  return {name, effect, summary:name + ' · ' + effect};
}
