# 02 — Deterministic Systems & Balance Formulas

This document defines the exact mathematical rules for `packages/sim-core`. Every formula here must be implemented deterministically (using the match's seeded PRNG) with unit tests verifying edge cases and invariants.

---

## 1. Turn & Economy Resolution Order

At the end of each civilization's turn (`END_TURN` command), `sim-core` processes updates in a strict, deterministic order:

1. **City Yields:** Sum Food, Production, Trade, and Culture for each city (sorted by `city.id`).
2. **City Science.** Base Science is population plus 2 for the capital Palace, worked-coast civilization bonuses, and flat building output (Library +2, University +4, Research Lab +6). Multiply by one plus the sum of science multipliers from buildings and civilization effects, round down per city, and sum across the empire.
3. **Treasury and upkeep.** Round each city's worked Trade after its Market, Bank, and wonder multipliers. Add coastal Gold bonuses, subtract the maintenance of its buildings, and sum across cities. Apply any civilization interest to the opening treasury, rounded down. Add net income. If upkeep would take the treasury below zero, sell the building with the highest maintenance (emit `BUILDING_SOLD`), then clamp the treasury at zero.
4. **Tech Progress:** Add Science to the active tech (with no active tech, bank it in `techProgress`); if `progress >= tech.cost`, unlock tech, carry over overflow Science, and emit `TECH_UNLOCKED`.
5. **City Growth & Production:** Apply Food to the growth bucket (a city whose empty store runs a deficit for 5 turns loses a citizen); apply Production to the active queue item (carry over up to `50%` overflow). Orders that can never be built leave the queue (`QUEUE_ITEM_DROPPED` / `WONDER_LOST`) and keep their production; obsolete units are built as their replacement; units waiting on a resource, growth or a launch tile keep stockpiling up to their cost.
6. **Culture & Borders:** Add Culture to city; check border radius level-up; run Civ III-style frontier loyalty check.
7. **Unit Refresh & Healing:** Reset unit movement points; heal idle units (`+15%` in neutral, `+25%` in friendly territory, `+40%` in friendly city).
8. **Victory Check:** Evaluate Domination, Technology (Spaceship arrival), Economic (World Bank), and Cultural (United Nations) win conditions.

---

## 2. City Growth, Production & Rush-Buying

### Food Required to Grow

To keep early expansion fast and late-game megacities bounded:

```text
foodToGrow(pop) = 16 + 6 * pop + floor(0.5 * pop^2)
```

| Current Pop | Food Needed for Next Pop | Net Food at +4/turn | Turns to Grow |
| --- | --- | --- | --- |
| 1 &rarr; 2 | 22 | +4 | 6 turns |
| 2 &rarr; 3 | 30 | +4 | 8 turns |
| 4 &rarr; 5 | 48 | +6 | 8 turns |
| 6 &rarr; 7 | 70 | +8 | 9 turns |
| 10 &rarr; 11 | 126 | +10 | 13 turns |

- **Food Consumption:** Each population point consumes `2 Food / turn`.
- Each population gain banks one tile improvement for that city. Placement extends from the city center or an improved plot into eligible owned land or coastal water. The per-tile bonus applies when the plot is worked. Pinned assignments take priority, followed by improved plots and governor focus.
- **Granary Effect:** Retains `50%` of the food bucket after growth (effectively doubling growth speed) and adds `+1 Food` to worked Grassland/Plains tiles.
- **Happiness Cap:** Each city starts with `3 Base Happy` + `1 per unique connected Luxury` + building bonuses (Temple `+2`, Cathedral `+3`, Colosseum `+2`). If `pop > happinessCap`, excess citizens become **Unhappy** and produce `0` yields (preventing runaway growth without annoying city-riot popups).

### Rush-Buying with Gold

Players can instantly finish any unit or non-Wonder building with Gold:

```text
remainingProd = max(0, item.cost - city.productionProgress)
rushCostGold  = ceil(remainingProd * 3.5)
// If city.productionProgress === 0, apply a 1.25x cold-start surcharge:
if (city.productionProgress === 0) rushCostGold = ceil(rushCostGold * 1.25)
```

- **Wonders** cannot be rush-bought with Gold (only accelerated by Great Builders/Engineers).

---

## 3. Combat Resolution & Army Math (Civ Rev 2 Style)

### Effective Combat Strength

Every combatant computes its effective strength before rolling:

```text
baseStat = isAttacker ? unit.attack : unit.defense
armyMult = unit.isArmy ? BALANCE.combat.armyMultiplier : 1.0   // 2.0

// Additive percentage modifiers (summed cleanly so players can read them in the tooltip)
modPct = 0
  + veteranBonus          // Veteran (2 wins): +0.25, Elite (5 wins): +0.50
  + positionBonus         // Defender only, capped at +0.50: Forest +0.20, Hills +0.25, Fortified +0.25, garrisoned Archer +0.10
  + structureBonus        // Defender only, outside the cap: Palace +0.15, City Walls +0.50 (walls ignored by gunpowder units)
  + classCounterBonus     // e.g., Pikeman vs Mounted +0.50, Siege vs City +0.50
  + navalSupportBonus     // +0.25 per adjacent friendly Cruiser/Battleship (max +0.50)

effectiveStrength = max(0.5, baseStat * armyMult * (1 + modPct))
```

### Multi-Round Resolution (Low-Variance, Tactically Fair)

Rather than a single coin flip (which causes frustrating Spearman-beats-Tank outliers), each combat runs **6 discrete skirmish rounds** (each unit starts with `6 HP` pips; Armies start with `12 HP` pips or `6` scaled pips—default **`6` pips for single units, `10` pips for Armies** so Armies feel durable and can survive bruised):

- In each round, the probability that the Attacker deals `1` damage pip to the Defender is:

```text
pAttackerHits = effectiveAtk / (effectiveAtk + effectiveDef)
```

- Otherwise, the Defender deals `1` damage pip to the Attacker.
- Combat ends when either unit reaches `0 HP`.
- **Cavalry Withdrawal:** Mounted units (`Horseman`, `Knight`, `Tank`) facing a non-mounted defender automatically retreat to their starting tile if reduced to `1 HP` while the defender still has `>= 2 HP` (once per combat).
- **Pre-Combat Win Probability Preview:** Because `6` vs `6` (or `10`) discrete Bernoulli rounds have a closed-form binomial/negative-binomial distribution, the UI computes the **exact analytical win probability (`0%` to `100%`)** in `< 0.05ms` with zero Monte Carlo jitter.

### Stack Defender Selection

When a tile contains multiple defending units, `sim-core` selects the active defender by:

1. Highest `effectiveDefense` against the incoming attacker (accounting for class counters like Pikeman vs. Horseman).
2. Tie-breaker: highest current `HP` percentage, then lowest `unit.id`.
3. Non-combat units (`Settler`) never defend if any combat unit is present; if alone, a `Settler` is captured and converted into `30 Gold` (or disbanded).

---

## 4. Cultural Borders & Frontier Flipping (Civ III Inspired)

### Border Radius Thresholds

| Border Level | Cumulative City Culture | Map Radius | Controlled Squares |
| --- | --- | --- | --- |
| Level 1 | 0 | 1 (`3x3` box) | 9 tiles |
| Level 2 | 20 | 2 (`5x5` minus corners) | 21 tiles |
| Level 3 | 100 | 3 (`7x7` rounded) | 37 tiles |
| Level 4 | 300 | 4 (`9x9` rounded) | 57 tiles |
| Level 5 | 800 | 5 (`11x11` rounded) | 81 tiles |

### Tile Ownership Contention

When two civilizations' city radii overlap on tile `T`, tile ownership goes to the civilization with the higher **Tile Cultural Pressure**:

```text
pressure(city, T) = (city.cultureTotal + 10) / (chebyshevDist(city.pos, T)^2 + 1)
```

### Frontier City Cultural Flipping

To preserve [Civilization III's](https://civilization.2k.com/civ-iii/) memorable peaceful city-flipping without feeling random or unfair, we use a **visible Loyalty Gauge** (`0` to `100`, starts at `100`):

- Each turn, for any non-Capital city whose adjacent ring contains `>= 3` tiles owned by a single rival civilization `R` that is neither an ally nor a declared friend:
  - Culture is local: each side sums the culture of its cities within 6 tiles, weighted by closeness.
  - `pressure = ceil((rivalLocalCulture - ownLocalCulture) * 0.5) - min(6, garrisonCount * 3)`
  - If `pressure > 0`, reduce `city.loyalty` by `min(15, pressure)` less Courthouse protection.
  - Otherwise, recover `city.loyalty` by `+4/turn` up to `100`.
- When `city.loyalty <= 0`, the city **flips peacefully** to civilization `R`, emits `CITY_FLIPPED`, and grants `+1` toward Cultural Victory. The old garrison marches out to a nearby tile rather than defecting. Players see a clear warning badge (`"Loyalty falling: 5 turns"`) so they can garrison troops or build a Temple to counter it.

---

## 5. Technology Cost Scaling

The 37 technologies span four eras. Researching the first technology in a new era advances the civilization immediately. Governments unlock separately through civic research.

| Era | Technologies | Base science cost |
| --- | --- | --- |
| Ancient | 10 | 25–60 |
| Medieval | 9 | 100–205 |
| Industrial | 9 | 250–490 |
| Modern | 9 | 395–2,500 |

Construction and University lead to Monarchy. A civilian economy can enter Modern through Economics, Engineering and Electricity. A military economy can enter through Steam Power, Rifling and Combustion. Democracy and Mass Production lead to Radio and the final government choice.

- **Catch-Up Discount:** For each surviving rival civilization you have met that already knows a tech, its cost drops by `research.diffusionPercent` (10%), for up to `research.diffusionRivals` (3) rivals, preventing unrecoverable tech snowballs.

### Government perks, investment and cultural achievements

Government perks live in `packages/content/data/techs.json`; the other values live in `packages/content/data/balance.json`.

- **Government perks (`governments[].perk`):** from the Medieval era on, each government tier offers four governments, one suited to each victory path. A perk applies only while its government is in power, so changing government changes the perk. Computer courts adopt the newest government that suits their victory plan. Gold governments (Merchant League, Customs Union, Federal Republic): +15% trade gold, Market and Bank 25% cheaper. Science governments (Scholastic Council, Democracy, Technocracy): +15% science, the Apollo Program and spaceship modules 20% cheaper, Scholars' Symposium rests 1 fewer turn. Production governments (Monarchy, Workers' Council, Planned Economy): units cost 10% less production. Cultural governments (Court of Patrons, Constitutional Monarchy, Cultural Commonwealth): culture per city instead of a gold, production or science yield, and the Festival of Arts rests 2 fewer turns. Science and cultural governments also give +1 more of their yield in each city of 8+ population (`perk.tallCityBonus`, `governments.tallPopulation`), so a tall empire of a few large cities is a real choice.
- **Reform period (`governments.reformTurns`, 10):** after a change of government, the court must wait 10 turns before adopting another government of the same or an older tier. A government from a newer tier is always open, so a new era never waits.
- **Tradition (`governments.traditionTurns`, 20; `traditionBonus`, 1):** a government held for 20 turns adds +1 to its yield in every city for as long as it stays in power. The turn report announces it (`GOVERNMENT_TRADITION`), and the Technology Tree and Victory screen count down to it.
- **Economic net worth:** the economic goal and the World Bank gate measure `gold + min(investedGold × economy.investmentPercent, victoryGold × economy.investmentCapPercent)`. Invested gold is gold spent rushing buildings and projects, on earthworks and on railways; rushed units do not count.
- **Cultural achievements (`culture.achievements`):** Wonder Quarter (4 wonders in one city), Festival Circuit (5 Festivals of Arts), A Temple in Every Town (Temples in 5 cities), On the Airwaves (Broadcast Towers in 3 cities). Each grants `culture.achievementMilestones`, plus `culture.firstAchievementBonus` for the first civilization to complete it.
- **Court intel:** rival courts read a civilization's net worth and milestone count only through a delegation at its court or an alliance (`hasCourtIntel`). Ships, Apollo (once seen) and World Bank construction stay public.

---

## 6. AI Utility Scoring Architecture

AI civilizations run inside `packages/sim-core/src/ai/` using deterministic **Utility Scoring** (zero randomness beyond tie-breaking via match PRNG), keeping turns fast (`< 50ms` per AI civ) and behavior legible.

### City Production Weights

Each candidate build item is scored by:

```text
score = basePriority * eraNeedWeight * personalityMult * urgencyBoost
```

- **Urgency Overrides:**
  - If `city.garrisonStrength < threatInRadius(3)`, multiply best defensive unit score by `4.0`.
  - If `civ.cityCount < targetCitiesForEra` and `city.pop >= 2` and a valid settle site exists within `8` tiles, multiply `Settler` score by `3.0`.
  - **Choosing the site (`settlement` in `balance.json`):** a candidate scores its two-tile radius from real tile yields, counting food `foodWeight` (2) times and the outer ring at `outerRingPercent` (60%). Tiles another city already holds count nothing; tiles another known city will also reach count half. A site with fewer than `feedingPlots` (4) tiles of 2+ food loses `shortfallPenalty` (6) per missing plot. A river through the centre adds `riverBonus` (2), and each luxury or strategic resource in reach that the court has not yet connected adds `newResourceBonus` (3). The search compares up to `searchSites` (40) candidates within 12 tiles. The same survey (`surveySettleSites`) drives the player's suggested-site pins: up to three sites at least three tiles apart that feed at least two citizens, each with the reasons behind its score.
  - **Keeping AI towns growing:** a computer city not set to production focus keeps at least +1 food when its land allows, swapping its lowest-food worked tile for the best-fed idle one. AI towns below population 4 keep balanced focus while building wonders. Player cities are unaffected.
  - If `civ.hasUnconnectedResource` is blocked only by a border expand, boost `Temple` / `Library` by `2.2`.

### Tactical Unit & Army AI

1. **Merge Check:** If 3 identical idle units are within `2` tiles of each other and not defending an active siege, path them together and issue `FORM_ARMY`.
2. **Attack Evaluation:** For each enemy within movement range, compute exact `winProb`. Attack if `winProb >= 0.62` (or `>= 0.50` for Aggressive leaders like Mongolia/Rome).
3. **Target Priority:** Capturable undefended City &rarr; Exposed Siege/Settler &rarr; Wounded Enemy Army &rarr; Pillaging/Holding Strategic Resource tile.

### Transparent Diplomacy Modifiers

Every AI-to-human relationship is the exact sum of visible factors (shown directly in the Diplomacy HUD):

| Factor | Modifier | Decay / Trigger |
| --- | --- | --- |
| **Base Personality** | `-1` to `+2` | Fixed per leader |
| **Active Resource Trade** | `+2` | While active |
| **Shared War / Peace Treaty** | `+2` | While active |
| **Close Borders Tension** | `-1` per 4 contested tiles | Recalculated each turn |
| **Military Weakness / Strength** | `-2` if player army `< 50%` of AI | Tempts Aggressive AIs |
| **Victory Threat** | `-3` | When the player is near a win: 50% of the cultural target (or the United Nations), 75% of the economic, domination or capital track, 3 spaceship modules, or a ship in flight |
| **Past War / Broken Deal** | `-4` | Decays by `+1` every 15 turns |
| **Declared War on Us** | up to `-3` | Fades over 40 turns after the observer was attacked |
| **Holds Our Cities** | `-2` per city founded by the observer | Up to `-6`, while held |
| **Past Dealings** | tribute paid `+1` / refused `-2` / extorted `-1`, honored pact `+2`, betrayal `-4` | Timed memories |

The AI's war, peace, tribute and alliance decisions built on these factors are described in [ai-statecraft.md](ai-statecraft.md).
