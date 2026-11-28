import { visitSite } from './discoveries.js';
import { campaignHandicap } from './handicap.js';
import { BUILDINGS_BY_ID, CIVS_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID } from '@meridian/content';
import type { CombatTerrain, SimEvent } from '../commands/types.js';
import { chebyshevDistance, getTileIndex, wrapX } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { City, GameState, GridCoord, Tile, Unit } from '../state/types.js';
import { getTileVisibility, recomputeVisibility } from './visibility.js';
import { atWar } from './diplomacy.js';

export interface CombatModifier {
  label: string;
  value: number;
}

export interface CombatPreview {
  attackerId: string;
  defenderId: string | null;
  attackerName: string;
  defenderName: string;
  attackerHp: number;
  defenderHp: number;
  attackerEffective: number;
  defenderEffective: number;
  terrain: CombatTerrain | null;
  attackerModifiers: CombatModifier[];
  defenderModifiers: CombatModifier[];
  winProbability: number; // 0 to 100
  shot?: { hitProbability: number; damage: number };
}

export function canShootUnit(state: GameState, shooter: Unit, target: Unit): boolean {
  const shot = UNITS_BY_ID[shooter.typeId]?.rangedShot;
  if (!shot || shooter.movesLeft <= 0 || shooter.resting || shooter.transportId || target.transportId ||
      shooter.ownerCivId === target.ownerCivId) return false;
  const distance = chebyshevDistance(shooter.pos, target.pos, state.map.width);
  const civ = state.civs.find(c => c.id === shooter.ownerCivId)!;
  return distance > 0 && distance <= shot.range && atWar(state, civ.id, target.ownerCivId) &&
    getTileVisibility(civ, target.pos.x, target.pos.y, state.map.width) === 'VISIBLE';
}

function getCityAt(state: GameState, coord: GridCoord): City | undefined {
  const wx = wrapX(coord.x, state.map.width);
  return Object.values(state.cities).find((c) => c.pos.x === wx && c.pos.y === coord.y);
}

export function computeEffectiveStrength(
  state: GameState,
  unit: Unit,
  isAttacker: boolean,
  targetTile: Tile,
  opponent?: Unit,
) {
  const def = UNITS_BY_ID[unit.typeId];
  const civ = state.civs.find((c) => c.id === unit.ownerCivId)!;
  const effect = CIVS_BY_ID[civ.templateId]?.effects;
  let baseStat = isAttacker ? (def?.attack ?? 1) : (def?.defense ?? 1);
  if (!isAttacker && unit.typeId === 'archer') baseStat += effect?.archerDefense ?? 0;
  if (civ.era >= 2) {
    if (isAttacker && (unit.isArmy || unit.typeId === 'swordsman'))
      baseStat += effect?.medievalArmyAttack ?? 0;
    if (isAttacker && unit.typeId === 'knight') baseStat += effect?.knightAttack ?? 0;
    if (!isAttacker && unit.typeId === 'pikeman') baseStat += effect?.pikemanDefense ?? 0;
  }
  const armyMult = unit.isArmy ? 3.0 : 1.0;

  const modifiers: CombatModifier[] = [];
  if (unit.isArmy) {
    modifiers.push({ label: 'Army (3x)', value: 3.0 });
  }

  let modPct = campaignHandicap(state, civ).strengthPercent / 100;
  if (modPct) modifiers.push({label: state.difficulty!, value: modPct});
  const terrain = TERRAIN_BY_ID[targetTile.terrain]!;
  const terrainBonus = isAttacker ? (def?.mounted ? terrain.mountedAttackBonus ?? 0 : 0) : terrain.defenseBonus;
  if (terrainBonus) {
    modPct += terrainBonus;
    modifiers.push({ label: terrain.name, value: terrainBonus });
  }
  if (unit.veteranTier === 1) {
    modPct += 0.5;
    modifiers.push({ label: 'Veteran', value: 0.5 });
  } else if (unit.veteranTier === 2) {
    modPct += 0.75;
    modifiers.push({ label: 'Elite', value: 0.75 });
  }

  if (isAttacker) {
    const city = getCityAt(state, targetTile);
    if (
      city &&
      def?.cityAttackBonus &&
      (!def.againstWallsOnly || city.buildings.includes('city_walls'))
    ) {
      modPct += def.cityAttackBonus;
      modifiers.push({ label: 'Siege', value: def.cityAttackBonus });
    }
    if (TERRAIN_BY_ID[targetTile.terrain]?.domain === 'land') {
      const ships = Object.values(state.units).filter(
        (u) =>
          u.ownerCivId === civ.id &&
          UNITS_BY_ID[u.typeId]?.coastalSupport &&
          ['coast', 'ocean'].includes(
            state.map.tiles[getTileIndex(u.pos.x, u.pos.y, state.map.width)]!.terrain,
          ) &&
          chebyshevDistance(targetTile, u.pos, state.map.width) === 1,
      );
      const support = Math.min(
        0.5,
        ships.reduce((sum, u) => sum + UNITS_BY_ID[u.typeId]!.coastalSupport!, 0),
      );
      if (support) {
        baseStat += civ.era >= 3 ? (effect?.navalSupport ?? 0) : 0;
        modPct += support;
        modifiers.push({ label: 'Coastal bombardment', value: support });
      }
    }
  }
  if (!isAttacker) {
    if (unit.fortified) {
      modPct += 0.5;
      modifiers.push({ label: 'Fortified', value: 0.5 });
    }
    const city = getCityAt(state, targetTile);
    if (city && city.ownerCivId === unit.ownerCivId) {
      if (unit.typeId === 'archer') {
        modPct += 0.5;
        modifiers.push({ label: 'Garrison Archer', value: 0.5 });
      }
      for (const id of city.buildings) {
        const building = BUILDINGS_BY_ID[id],
          bonus = building?.effects.cityDefenseBonus;
        if (
          building &&
          bonus &&
          !(id === 'city_walls' && opponent && UNITS_BY_ID[opponent.typeId]?.ignoresWalls)
        ) {
          modPct += bonus;
          modifiers.push({ label: building.name, value: bonus });
        }
      }
    }
  }

  const strength = Math.max(0.5, baseStat * armyMult * (1 + modPct));
  return { strength, modifiers, terrainBonus };
}

export function selectBestDefender(
  state: GameState,
  target: GridCoord,
  attackerCivId: string,
  attacker?: Unit,
): Unit | null {
  const wx = wrapX(target.x, state.map.width);
  const tile = state.map.tiles[getTileIndex(wx, target.y, state.map.width)];
  if (!tile) return null;

  const defenders = Object.values(state.units).filter(
    (u) =>
      !u.transportId && u.pos.x === wx && u.pos.y === target.y && u.ownerCivId !== attackerCivId,
  );
  if (defenders.length === 0) return null;

  const combatDefenders = defenders.filter((u) => {
    const d = UNITS_BY_ID[u.typeId];
    return d && d.attack > 0;
  });
  const pool = combatDefenders.length > 0 ? combatDefenders : defenders;

  pool.sort((a, b) => {
    const strA = computeEffectiveStrength(state, a, false, tile, attacker).strength;
    const strB = computeEffectiveStrength(state, b, false, tile, attacker).strength;
    if (strB !== strA) return strB - strA;
    const hpPctA = a.hp / a.maxHp;
    const hpPctB = b.hp / b.maxHp;
    if (hpPctB !== hpPctA) return hpPctB - hpPctA;
    return a.id.localeCompare(b.id);
  });

  return pool[0] ?? null;
}

/**
 * Exact analytical win probability (0..1) for attacker with `atkHp` pips
 * against defender with `defHp` pips, given per-round hit probability `pAtkHits`.
 */
export function computeExactWinProbability(
  atkHp: number,
  defHp: number,
  pAtkHits: number,
  withdraw = false,
): number {
  if (atkHp <= 0) return 0;
  if (defHp <= 0) return 1;
  const pDefHits = 1 - pAtkHits;

  const dp: number[][] = Array.from({ length: atkHp + 1 }, () =>
    new Array<number>(defHp + 1).fill(0),
  );
  for (let a = 1; a <= atkHp; a++) dp[a]![0] = 1;
  for (let d = 1; d <= defHp; d++) dp[0]![d] = 0;

  for (let a = 1; a <= atkHp; a++) {
    for (let d = 1; d <= defHp; d++) {
      dp[a]![d] =
        pAtkHits * dp[a]![d - 1]! + (withdraw && a === 2 && d >= 2 ? 0 : pDefHits * dp[a - 1]![d]!);
    }
  }
  return dp[atkHp]![defHp]!;
}

function matchup(state: GameState, attacker: Unit, defender: Unit, tile: Tile) {
  const attack = computeEffectiveStrength(state, attacker, true, tile);
  const defense = computeEffectiveStrength(state, defender, false, tile, attacker);
  const terrain = defender.typeId === 'settler' && !UNITS_BY_ID[attacker.typeId]?.rangedShot ? null : {
    id: tile.terrain, attackBonus: attack.terrainBonus, defenseBonus: defense.terrainBonus,
  };
  return {attack, defense, terrain, pAtkHits: attack.strength / (attack.strength + defense.strength)};
}

export function previewCombat(
  state: GameState,
  attackerId: string,
  target: GridCoord,
): CombatPreview | null {
  const attacker = state.units[attackerId];
  if (!attacker) return null;
  const atkDef = UNITS_BY_ID[attacker.typeId];
  if (!atkDef || atkDef.attack <= 0) return null;

  const wx = wrapX(target.x, state.map.width);
  const tile = state.map.tiles[getTileIndex(wx, target.y, state.map.width)];
  if (!tile) return null;

  const defender = selectBestDefender(state, { x: wx, y: target.y }, attacker.ownerCivId, attacker);

  if (!defender) {
    const city = getCityAt(state, { x: wx, y: target.y });
    if (!city || city.ownerCivId === attacker.ownerCivId) return null;
    const atkCalc = computeEffectiveStrength(state, attacker, true, tile);
    return {
      attackerId: attacker.id,
      defenderId: null,
      attackerName: atkDef.name,
      defenderName: `${city.name} (Undefended)`,
      attackerHp: attacker.hp,
      defenderHp: 0,
      attackerEffective: atkCalc.strength,
      defenderEffective: 0,
      terrain: null,
      attackerModifiers: atkCalc.modifiers,
      defenderModifiers: [],
      winProbability: 100,
    };
  }

  const defDef = UNITS_BY_ID[defender.typeId];
  const {attack: atkCalc, defense: defCalc, terrain, pAtkHits} = matchup(state, attacker, defender, tile);
  const winProb =
    atkDef.rangedShot ? (defender.hp <= atkDef.rangedShot.damage ? pAtkHits * 100 : 0) : defender.typeId === 'settler'
      ? 100
      : computeExactWinProbability(
          attacker.hp,
          defender.hp,
          pAtkHits,
          canWithdraw(attacker, defender),
        ) * 100;

  return {
    attackerId: attacker.id,
    defenderId: defender.id,
    attackerName: attacker.isArmy ? `${atkDef.name} Army` : atkDef.name,
    defenderName: defender.isArmy
      ? `${defDef?.name ?? defender.typeId} Army`
      : (defDef?.name ?? defender.typeId),
    attackerHp: attacker.hp,
    defenderHp: defender.hp,
    attackerEffective: Number(atkCalc.strength.toFixed(2)),
    defenderEffective: Number(defCalc.strength.toFixed(2)),
    terrain,
    attackerModifiers: atkCalc.modifiers,
    defenderModifiers: defCalc.modifiers,
    winProbability: winProb,
    ...(atkDef.rangedShot && {shot: {hitProbability: pAtkHits * 100, damage: Math.min(defender.hp, atkDef.rangedShot.damage)}}),
  };
}

function canWithdraw(attacker: Unit, defender: Unit) {
  return !!UNITS_BY_ID[attacker.typeId]?.mounted && !UNITS_BY_ID[defender.typeId]?.mounted;
}

function awardWinPromotion(unit: Unit): void {
  unit.winsCount += 1;
  if (unit.winsCount >= 4 && unit.veteranTier < 2) {
    unit.veteranTier = 2;
  } else if (unit.winsCount >= 2 && unit.veteranTier < 1) {
    unit.veteranTier = 1;
  }
}

function occupyTile(state: GameState, attacker: Unit, tile: Tile): string | undefined {
  attacker.pos = { x: tile.x, y: tile.y };
  for (const id of attacker.cargoUnitIds) state.units[id]!.pos = { ...attacker.pos };
  const city = getCityAt(state, tile);
  if (!city || city.ownerCivId === attacker.ownerCivId) return;
  const civ = state.civs.find((c) => c.id === attacker.ownerCivId)!;
  const reward = city.population * 10;
  civ.gold += Math.floor(
    reward *
      (1 + (civ.era >= 3 ? (CIVS_BY_ID[civ.templateId]?.effects.conquestGoldMultiplier ?? 0) : 0)),
  );
  city.ownerCivId = attacker.ownerCivId;
  city.isCapital = city.id === 'city_' + civ.templateId + '_1';
  city.loyalty = 100;
  city.loyaltyLoss = 0;
  tile.ownerCivId = attacker.ownerCivId;
  return city.id;
}

function spendAttack(unit: Unit) {
  unit.attacksUsed = (unit.attacksUsed ?? 0) + 1;
  unit.movesLeft =
    unit.attacksUsed >= (UNITS_BY_ID[unit.typeId]?.attacksPerTurn ?? 1)
      ? 0
      : Math.max(0, unit.movesLeft - 1);
  unit.fortified = false;
}

export function resolveCombat(state: GameState, attackerId: string, target: GridCoord): SimEvent[] {
  const attacker = state.units[attackerId];
  if (!attacker) return [];
  const wx = wrapX(target.x, state.map.width);
  const tile = state.map.tiles[getTileIndex(wx, target.y, state.map.width)];
  if (!tile) return [];

  const events: SimEvent[] = [];
  const defender = selectBestDefender(state, { x: wx, y: target.y }, attacker.ownerCivId, attacker);

  // Undefended city capture
  if (!defender) {
    const city = getCityAt(state, { x: wx, y: target.y });
    if (city && city.ownerCivId !== attacker.ownerCivId) {
      occupyTile(state, attacker, tile);
      spendAttack(attacker);
      recomputeVisibility(state, attacker.ownerCivId);
      events.push({
        type: 'COMBAT_RESOLVED',
        attackerId: attacker.id,
        defenderId: null,
        terrain: null,
        target: { x: wx, y: target.y },
        attackerHpAfter: attacker.hp,
        defenderHpAfter: 0,
        attackerWon: true,
        capturedCityId: city.id,
      });
      events.push(...visitSite(state, attacker.ownerCivId, tile));
      events.push({ type: 'FOG_UPDATED', civId: attacker.ownerCivId });
    }
    return events;
  }

  const settler = defender.typeId === 'settler';
  spendAttack(attacker);
  const shot = UNITS_BY_ID[attacker.typeId]?.rangedShot;
  if (shot) {
    const battle = matchup(state, attacker, defender, tile);
    const damage = nextRandom(state) < battle.pAtkHits ? Math.min(defender.hp, shot.damage) : 0;
    defender.hp -= damage;
    if (defender.hp === 0) {
      for (const id of defender.cargoUnitIds) delete state.units[id];
      delete state.units[defender.id];
      if (!settler) awardWinPromotion(attacker);
    }
    return [{type:'RANGED_ATTACK_RESOLVED', attackerId, defenderId:defender.id, target:{x:wx,y:target.y},
      damage, defenderHpAfter:defender.hp, terrain:battle.terrain}];
  }
  let terrain: CombatTerrain | null = null;
  if (!settler) {
    const battle = matchup(state, attacker, defender, tile);
    const {pAtkHits} = battle;
    terrain = battle.terrain;

    const withdraw = canWithdraw(attacker, defender);
    while (attacker.hp > 0 && defender.hp > 0) {
      if (nextRandom(state) < pAtkHits) {
        defender.hp--;
      } else {
        attacker.hp--;
        if (withdraw && attacker.hp === 1 && defender.hp >= 2) {
          return [{
            type: 'COMBAT_RESOLVED', attackerId: attacker.id, defenderId: defender.id,
            target: { x: wx, y: target.y }, terrain, attackerHpAfter: attacker.hp, defenderHpAfter: defender.hp,
            attackerWon: false, withdrew: true,
          }];
        }
      }
    }
  }

  const attackerWon = settler || defender.hp <= 0;
  if (attackerWon) {
    for (const id of defender.cargoUnitIds) delete state.units[id];
    delete state.units[defender.id];
    if (!settler) awardWinPromotion(attacker);

    const occupied = !Object.values(state.units).some(u =>
      u.ownerCivId !== attacker.ownerCivId && u.pos.x === tile.x && u.pos.y === tile.y);
    const capturedCityId = occupied ? occupyTile(state, attacker, tile) : undefined;
    const captiveGold = settler ? 30 : 0;
    if (captiveGold) state.civs.find(c => c.id === attacker.ownerCivId)!.gold += captiveGold;
    const discoveries = occupied ? visitSite(state, attacker.ownerCivId, tile) : [];
    const camp = discoveries.find(e => e.type === 'SITE_DISCOVERED' && e.site === 'camp');
    const goldLooted = captiveGold + (camp?.type === 'SITE_DISCOVERED' && camp.reward.kind === 'gold' ? camp.reward.amount : 0);

    recomputeVisibility(state, attacker.ownerCivId);
    events.push({
      type: 'COMBAT_RESOLVED',
      attackerId: attacker.id,
      defenderId: defender.id,
      target: { x: wx, y: target.y },
      attackerHpAfter: attacker.hp,
      defenderHpAfter: 0,
      attackerWon: true,
      terrain,
      capturedCityId,
      goldLooted: goldLooted > 0 ? goldLooted : undefined,
    });
    events.push(...discoveries);
    events.push({ type: 'FOG_UPDATED', civId: attacker.ownerCivId });
  } else {
    for (const id of attacker.cargoUnitIds) delete state.units[id];
    delete state.units[attacker.id];
    awardWinPromotion(defender);
    recomputeVisibility(state, attacker.ownerCivId);
    events.push({
      type: 'COMBAT_RESOLVED',
      attackerId: attacker.id,
      defenderId: defender.id,
      target: { x: wx, y: target.y },
      attackerHpAfter: 0,
      defenderHpAfter: defender.hp,
      attackerWon: false,
      terrain,
    });
    events.push({ type: 'FOG_UPDATED', civId: attacker.ownerCivId });
  }

  return events;
}
