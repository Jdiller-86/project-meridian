import { visitSite } from './discoveries.js';
import { campaignHandicap } from './handicap.js';
import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, TERRAIN_BY_ID, POSITION_DEFENSE, SITE_DEFENSES, UNIT_LIST, UNITS_BY_ID, type BuildingDef, type UnitDef } from '@meridian/content';
import type { CombatTerrain, SimEvent } from '../commands/types.js';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import { nextRandom } from '../rng/mulberry32.js';
import type { City, Civilization, GameState, GridCoord, Tile, Unit } from '../state/types.js';
import { getTileVisibility, recomputeVisibility } from './visibility.js';
import { atWar, recordWarScore, relation, TRADE_DURATION } from './diplomacy.js';
import { ensureCapital, isEliminated } from './victory.js';
import { isCoastEmbarked, upgradeLine } from './units.js';

export interface CombatModifier {
  label: string;
  value: number;
}

export interface CombatPreview {
  attackerId: string;
  defenderId: string | null;
  attackerName: string;
  defenderName: string;
  siteOwnerId?: string;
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
  return !target.transportId && canShootTarget(state, shooter, target.pos, target.ownerCivId);
}

export function canShootTarget(state: GameState, shooter: Unit, target: GridCoord, owner: string): boolean {
  const shot = UNITS_BY_ID[shooter.typeId]?.rangedShot;
  if (!shot || shooter.movesLeft <= 0 || shooter.resting || shooter.transportId || isCoastEmbarked(state, shooter)) return false;
  const distance = chebyshevDistance(shooter.pos, target, state.map.width);
  const civ = state.civs.find(c => c.id === shooter.ownerCivId)!;
  return distance > 0 && distance <= shot.range && atWar(state, civ.id, owner) &&
    getTileVisibility(civ, target.x, target.y, state.map.width) === 'VISIBLE';
}

function getCityAt(state: GameState, coord: GridCoord): City | undefined {
  const wx = wrapX(coord.x, state.map.width);
  return Object.values(state.cities).find((c) => c.pos.x === wx && c.pos.y === coord.y);
}

function positionDefense(tile: Tile, city?: City, opponent?: Unit, unit?: Unit) {
  const terrain = TERRAIN_BY_ID[tile.terrain]!;
  const modifiers: CombatModifier[] = [];
  let remaining = POSITION_DEFENSE.maximumPercent;
  function add(label: string, percent: number) {
    const used = Math.min(remaining, percent);
    if (used > 0) modifiers.push({label, value: used / 100});
    remaining -= used;
    return used / 100;
  }
  const terrainBonus = add(terrain.name, Math.round(terrain.defenseBonus * 100));
  if (unit?.fortified) add('Fortified', POSITION_DEFENSE.fortifiedPercent);
  let wallBonus = 0;
  if (city && (!unit || city.ownerCivId === unit.ownerCivId)) {
    const own = unit && UNITS_BY_ID[unit.typeId];
    if (own?.rangedShot && !own.cityAttackBonus) add('Garrison ' + own.name, POSITION_DEFENSE.garrisonArcherPercent);
    if (city.isCapital) {
      const palace = POSITION_DEFENSE.capitalPercent / 100;
      modifiers.push({ label: 'Palace', value: palace });
      wallBonus += palace;
    }
    // Defensive buildings do not stack: the strongest one that holds against this attacker counts.
    const building = strongestDefense(city.buildings, opponent && UNITS_BY_ID[opponent.typeId]);
    if (building) {
      const value = building.effects.cityDefenseBonus!;
      modifiers.push({ label: building.name, value });
      wallBonus += value;
    }
  }
  return {modifiers, terrainBonus, bonus: (POSITION_DEFENSE.maximumPercent - remaining) / 100 + wallBonus};
}

/** How much a defensive building adds against an attacker (or against a typical land assault when none is given). */
export function defenseAgainst(building: BuildingDef, attacker?: UnitDef) {
  const { cityDefenseBonus = 0, defenseAgainst = ['land', 'naval'], breachedByGunpowder } = building.effects;
  if (!defenseAgainst.includes(attacker?.domain ?? 'land')) return 0;
  if (breachedByGunpowder && attacker?.ignoresWalls) return 0;
  return cityDefenseBonus;
}

/** The defensive building in a city that counts against this attacker. */
export function strongestDefense(buildings: readonly string[], attacker?: UnitDef) {
  return buildings.map(id => BUILDINGS_BY_ID[id]).filter((b): b is BuildingDef => !!b && defenseAgainst(b, attacker) > 0)
    .sort((a, b) => defenseAgainst(b, attacker) - defenseAgainst(a, attacker))[0];
}

/** A civilization's current attackers: researched units that have no researched successor in their line. */
export function frontlineUnits(civ: Civilization) {
  const known = (u: UnitDef) => !u.unlockTech || civ.unlockedTechs.includes(u.unlockTech);
  return UNIT_LIST.filter(u => u.attack > 0 && known(u) && !upgradeLine(u.id).some(known));
}

/** Whether a defensive building would hold against an attacker some rival can field now. Ships count only against a city on the water. */
export function defenseMatters(state: GameState, civId: string, building: BuildingDef, city?: City) {
  const onWater = !city || getNeighbors8(city.pos, state.map.width, state.map.height)
    .some(n => TERRAIN_BY_ID[state.map.tiles[getTileIndex(n.x, n.y, state.map.width)]!.terrain]?.domain === 'naval');
  return state.civs.some(r => r.id !== civId && r.templateId !== 'barbarians' && !isEliminated(state, r) &&
    frontlineUnits(r).some(u => (onWater || u.domain !== 'naval') && defenseAgainst(building, u) > 0));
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
  if (civ.era === 4 && isAttacker && unit.isArmy) baseStat += effect?.modernArmyAttack ?? 0;
  const armyMult = unit.isArmy ? BALANCE.combat.armyMultiplier : 1.0;

  const modifiers: CombatModifier[] = [];
  if (unit.isArmy) {
    modifiers.push({ label: 'Army (' + armyMult + 'x)', value: armyMult });
  }

  let modPct = campaignHandicap(state, civ).strengthPercent / 100;
  if (modPct) modifiers.push({label: state.difficulty!, value: modPct});
  const terrain = TERRAIN_BY_ID[targetTile.terrain]!;
  let terrainBonus = isAttacker && def?.mounted ? terrain.mountedAttackBonus ?? 0 : 0;
  let positionModifiers: CombatModifier[] = [];
  if (terrainBonus) {
    modPct += terrainBonus;
    modifiers.push({ label: terrain.name, value: terrainBonus });
  }
  if (unit.veteranTier === 1) {
    modPct += BALANCE.combat.veteranBonus;
    modifiers.push({ label: 'Veteran', value: BALANCE.combat.veteranBonus });
  } else if (unit.veteranTier === 2) {
    modPct += BALANCE.combat.eliteBonus;
    modifiers.push({ label: 'Elite', value: BALANCE.combat.eliteBonus });
  }

  if (isAttacker) {
    const city = getCityAt(state, targetTile);
    if (city && def?.cityAttackBonus) {
      const siegeBonus =
        !def.againstWallsOnly || !!strongestDefense(city.buildings)
          ? def.cityAttackBonus
          : def.cityAttackBonus * 0.5;
      modPct += siegeBonus;
      modifiers.push({ label: 'Siege', value: siegeBonus });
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
    const position = positionDefense(targetTile, getCityAt(state, targetTile), opponent, unit);
    modPct += position.bonus;
    terrainBonus = position.terrainBonus;
    positionModifiers = position.modifiers;
    modifiers.push(...positionModifiers);
  }

  const strength = Math.max(0.5, baseStat * armyMult * (1 + modPct));
  return { strength, modifiers, terrainBonus, positionModifiers };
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

export function siteDefense(state: GameState, tile: Tile) {
  const city = getCityAt(state, tile);
  if (!city && !tile.hasBarbarianCamp) return null;
  const base = SITE_DEFENSES[city ? 'city' : 'camp'];
  const ownerCiv = city ? state.civs.find((c) => c.id === city.ownerCivId) : undefined;
  const byEra = 'strengthByEra' in base ? base.strengthByEra : undefined;
  const scaled = city && ownerCiv
    ? { ...base, strength: byEra?.[ownerCiv.era - 1] ?? base.strength + (ownerCiv.era - 1) } : base;
  return {
    owner: city?.ownerCivId ?? 'civ_barbarians', name: city ? city.name + ' militia' : 'Camp guards',
    hp: tile.siteDefenseHp ?? base.hp, base: scaled, city,
  };
}

export function recoverSiteDefenses(state: GameState, owner: string): SimEvent[] {
  const events: SimEvent[] = [];
  for (const tile of state.map.tiles) {
    if (tile.siteDefenseHp === undefined) continue;
    const site = siteDefense(state, tile);
    if (site?.owner !== owner) continue;
    const besieged = Object.values(state.units).some(u => !u.transportId && UNITS_BY_ID[u.typeId]!.attack > 0 &&
      atWar(state, owner, u.ownerCivId) && chebyshevDistance(u.pos, tile, state.map.width) <= 1);
    if (besieged) continue;
    const hp = Math.min(site.hp + 1, site.base.hp);
    if (hp === site.base.hp) delete tile.siteDefenseHp;
    else tile.siteDefenseHp = hp;
    events.push({type:'SITE_DEFENSE_RECOVERED', target:{x:tile.x,y:tile.y}, hp});
  }
  return events;
}

function matchup(state: GameState, attacker: Unit, defender: Unit | null, tile: Tile) {
  const type = UNITS_BY_ID[attacker.typeId]!;
  if (attacker.transportId || isCoastEmbarked(state, attacker) ||
    (type.domain === 'land' && !type.rangedShot && TERRAIN_BY_ID[tile.terrain]!.domain === 'naval')) return null;
  const attack = computeEffectiveStrength(state, attacker, true, tile);
  const site = siteDefense(state, tile);
  let defense;
  if (defender) defense = computeEffectiveStrength(state, defender, false, tile, attacker);
  else {
    if (!site || site.owner === attacker.ownerCivId) return null;
    const position = positionDefense(tile, site.city, attacker);
    defense = {strength: site.base.strength * (1 + position.bonus), modifiers: position.modifiers,
      terrainBonus: position.terrainBonus, positionModifiers: position.modifiers};
  }
  const unopposed = defender ? !!UNITS_BY_ID[defender.typeId]?.canFoundCity && !UNITS_BY_ID[attacker.typeId]?.rangedShot : site!.hp === 0;
  const otherDefense = defense.positionModifiers.slice(defense.terrainBonus ? 1 : 0);
  const terrain = unopposed ? null : {
    id: tile.terrain, attackBonus: attack.terrainBonus, defenseBonus: defense.terrainBonus,
    ...(otherDefense.length > 0 && {otherDefense}),
  };
  return {attack, defense, terrain, site, hp: defender?.hp ?? site!.hp,
    pAtkHits: attack.strength / (attack.strength + defense.strength)};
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

  const battle = matchup(state, attacker, defender, tile);
  if (!battle) return null;
  const {attack: atkCalc, defense: defCalc, terrain, pAtkHits, hp, site} = battle;
  if (atkDef.rangedShot && !hp) return null;
  const winProb = atkDef.rangedShot ? (hp <= atkDef.rangedShot.damage ? pAtkHits * 100 : 0)
    : defender && UNITS_BY_ID[defender.typeId]?.canFoundCity ? 100
    : computeExactWinProbability(attacker.hp, hp, pAtkHits, canWithdraw(attacker, defender)) * 100;
  return {
    attackerId: attacker.id,
    defenderId: defender?.id ?? null,
    attackerName: attacker.isArmy ? atkDef.name + ' Army' : atkDef.name,
    defenderName: defender ? UNITS_BY_ID[defender.typeId]!.name + (defender.isArmy ? ' Army' : '') : site!.name,
    ...(!defender && {siteOwnerId:site!.owner}),
    attackerHp: attacker.hp,
    defenderHp: hp,
    attackerEffective: Number(atkCalc.strength.toFixed(2)),
    defenderEffective: Number(defCalc.strength.toFixed(2)),
    terrain,
    attackerModifiers: atkCalc.modifiers,
    defenderModifiers: defCalc.modifiers,
    winProbability: winProb,
    ...(atkDef.rangedShot && {shot: {hitProbability: pAtkHits * 100, damage: Math.min(hp, atkDef.rangedShot.damage)}}),
  };
}

function canWithdraw(attacker: Unit, defender: Unit | null) {
  const atk = UNITS_BY_ID[attacker.typeId];
  return !!atk?.mounted && atk.era <= 3 && !(defender && UNITS_BY_ID[defender.typeId]?.mounted);
}

function awardWinPromotion(unit: Unit): void {
  unit.winsCount += 1;
  if (unit.winsCount >= BALANCE.combat.eliteWins && unit.veteranTier < 2) {
    unit.veteranTier = 2;
  } else if (unit.winsCount >= BALANCE.combat.veteranWins && unit.veteranTier < 1) {
    unit.veteranTier = 1;
  }
}

function scoreKill(state: GameState, winner: string, loser: Unit) {
  recordWarScore(state, winner, loser.ownerCivId, loser.isArmy ? BALANCE.warScore.armyKill : BALANCE.warScore.unitKill);
}

function occupyTile(state: GameState, attacker: Unit, tile: Tile, events: SimEvent[]): string | undefined {
  const city = getCityAt(state, tile);
  if (city && city.ownerCivId !== attacker.ownerCivId && attacker.ownerCivId === 'civ_barbarians') {
    // Barbarian raiders sack the town and fall back: they pillage gold,
    // population and the work in progress but never hold a civilized city.
    const victim = state.civs.find((c) => c.id === city.ownerCivId);
    if (victim) victim.gold = Math.max(0, victim.gold - city.population * 10);
    if (city.population > 1) city.population -= 1;
    city.productionProgress = 0;
    tile.siteDefenseHp = 1;
    return;
  }
  attacker.pos = { x: tile.x, y: tile.y };
  for (const id of attacker.cargoUnitIds) state.units[id]!.pos = { ...attacker.pos };
  if (!city || city.ownerCivId === attacker.ownerCivId) return;
  const civ = state.civs.find((c) => c.id === attacker.ownerCivId)!;
  const reward = city.population * 10;
  civ.gold += Math.floor(
    reward *
      (1 + (civ.era >= 3 ? (CIVS_BY_ID[civ.templateId]?.effects.conquestGoldMultiplier ?? 0) : 0)),
  );
  const previousOwner = city.ownerCivId;
  const wasOriginalCapital = city.id === 'city_' + state.civs.find(c => c.id === previousOwner)?.templateId + '_1';
  recordWarScore(state, attacker.ownerCivId, previousOwner,
    wasOriginalCapital ? BALANCE.warScore.capitalCapture : BALANCE.warScore.cityCapture);
  city.ownerCivId = attacker.ownerCivId;
  city.isCapital = false;
  city.loyalty = 50;
  city.loyaltyLoss = 0;
  city.productionQueue = [];
  city.productionProgress = 0;
  city.lockedTiles = [];
  delete city.bankTurns;
  delete city.caravans;
  delete city.pendingImprovements;
  tile.ownerCivId = attacker.ownerCivId;
  // Conquering cities draws warmonger concern from met third-party nations (never softening harsher betrayal penalties).
  for (const other of state.civs) {
    if (
      other.id === attacker.ownerCivId ||
      other.id === previousOwner ||
      other.templateId === 'barbarians' ||
      isEliminated(state, other) ||
      !relation(state, other.id, attacker.ownerCivId).met ||
      atWar(state, other.id, previousOwner)
    )
      continue;
    const witness = relation(state, other.id, attacker.ownerCivId);
    const prev = (witness.warReactions ?? []).find(
      (r) => r.until > state.turn && r.aggressor === attacker.ownerCivId && r.victim === previousOwner,
    );
    const change = prev ? Math.min(prev.change, -2) : -2;
    witness.warReactions = [
      ...(witness.warReactions ?? []).filter(
        (r) => r.until > state.turn && (r.aggressor !== attacker.ownerCivId || r.victim !== previousOwner),
      ),
      { aggressor: attacker.ownerCivId, victim: previousOwner, change, until: state.turn + TRADE_DURATION },
    ];
  }
  // A ship in flight cannot land while an enemy holds its original capital. It stays in
  // orbit: the launcher wins once it holds that capital again at or after arrival.
  const launcher = state.civs.find(c => c.id === previousOwner);
  if (launcher?.arrivalTurn !== undefined && wasOriginalCapital)
    events.push({ type: 'SPACESHIP_GROUNDED', civId: launcher.id, byCivId: attacker.ownerCivId });
  events.push(...ensureCapital(state, attacker.ownerCivId), ...ensureCapital(state, previousOwner));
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

  const battle = matchup(state, attacker, defender, tile);
  if (!battle) return [];
  const {terrain, site, pAtkHits} = battle;
  let hp = battle.hp;
  const sides = {attackerId, defenderId: defender?.id ?? null, ...(!defender && {siteOwnerId:site!.owner}),
    target:{x:wx, y:target.y}, terrain};
  const settler = defender && UNITS_BY_ID[defender.typeId]?.canFoundCity;
  const recordDamage = () => {
    if (defender) defender.hp = hp;
    else tile.siteDefenseHp = hp;
  };
  const removeUnit = (unit: Unit) => {
    for (const id of unit.cargoUnitIds) delete state.units[id];
    delete state.units[unit.id];
  };
  const shot = UNITS_BY_ID[attacker.typeId]?.rangedShot;
  if (shot && hp === 0) return [];
  spendAttack(attacker);
  if (shot) {
    const damage = nextRandom(state) < pAtkHits ? Math.min(hp, shot.damage) : 0;
    hp -= damage;
    if (damage) recordDamage();
    if (hp === 0 && defender) {
      removeUnit(defender);
      if (!settler) {
        awardWinPromotion(attacker);
        scoreKill(state, attacker.ownerCivId, defender);
      }
    }
    return [{type:'RANGED_ATTACK_RESOLVED', ...sides, damage, defenderHpAfter:hp}];
  }
  const withdraw = canWithdraw(attacker, defender);
  while (!settler && attacker.hp > 0 && hp > 0) {
    if (nextRandom(state) < pAtkHits) hp--;
    else {
      attacker.hp--;
      if (withdraw && attacker.hp === 1 && hp >= 2) {
        recordDamage();
        return [{type:'COMBAT_RESOLVED', ...sides, attackerHpAfter:1, defenderHpAfter:hp, attackerWon:false, withdrew:true}];
      }
    }
  }
  const attackerWon = settler || hp === 0;
  let capturedCityId: string | undefined;
  let goldLooted = 0;
  if (attackerWon) {
    if (defender) removeUnit(defender);
    if (!settler && battle.hp > 0) awardWinPromotion(attacker);
    if (defender && !settler) scoreKill(state, attacker.ownerCivId, defender);
    if (settler) {
      goldLooted = 30;
      state.civs.find(c => c.id === attacker.ownerCivId)!.gold += goldLooted;
    }
    // A field unit screens the site. Its defeat exposes the stationary defense.
    const siteStillDefends = defender && site && site.owner !== attacker.ownerCivId && site.hp > 0;
    const airRaid = UNITS_BY_ID[attacker.typeId]?.domain === 'air';
    if (!airRaid && !siteStillDefends && !Object.values(state.units).some(u =>
      u.ownerCivId !== attacker.ownerCivId && u.pos.x === tile.x && u.pos.y === tile.y)) {
      if (site && site.owner !== attacker.ownerCivId) delete tile.siteDefenseHp;
      capturedCityId = occupyTile(state, attacker, tile, events);
      events.push(...visitSite(state, attacker.ownerCivId, tile));
      for (const e of events) if (e.type === 'SITE_DISCOVERED' && e.site === 'camp')
        goldLooted += e.reward.kind === 'gold' ? e.reward.amount : (e.goldBounty ?? 0);
    }
  } else {
    recordDamage();
    removeUnit(attacker);
    if (defender) {
      awardWinPromotion(defender);
      scoreKill(state, defender.ownerCivId, attacker);
    } else if (site) recordWarScore(state, site.owner, attacker.ownerCivId,
      attacker.isArmy ? BALANCE.warScore.armyKill : BALANCE.warScore.unitKill);
  }
  events.unshift({type:'COMBAT_RESOLVED', ...sides, attackerHpAfter:attacker.hp, defenderHpAfter:attackerWon ? 0 : hp,
    attackerWon, capturedCityId, goldLooted:goldLooted || undefined});
  recomputeVisibility(state, attacker.ownerCivId);
  events.push({type:'FOG_UPDATED', civId:attacker.ownerCivId});
  return events;
}
