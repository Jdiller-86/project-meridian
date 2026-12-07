# 01 — Game Design Document (Project Meridian)

## 1. Vision & Design Pillars

**Project Meridian** is a web-first, turn-based 4X strategy game designed to deliver the addictive "one more turn" loop in a **2-to-3-hour single-sitting campaign**. It blends the brisk, approachable pacing and Army-merging combat of [Sid Meier's Civilization Revolution 2](https://civilization.2k.com/civ-revolution-2/) with the territorial cultural borders and strategic resource geopolitics of [Sid Meier's Civilization III](https://civilization.2k.com/civ-iii/).

### Core Design Pillars

1. **Zero Clerical Busywork:** No manual Worker or Builder units. Cities automatically upgrade and connect tiles via buildings, cultural expansion, and one-click tile development projects.
2. **Every Turn Has a Tempting Decision:** Overlapping payoff timers (a city finishes a build in 2 turns, a scout reaches a ruin in 1 turn, Iron Working completes in 3 turns) keep momentum high from Turn 1 to Turn 200.
3. **Tactical Depth Without Traffic Jams:** Classic **2:1 isometric square grid** with **Civ Rev 2-style unit stacking**—multiple units can occupy one square, and 3 identical units on the same tile can merge into a single **Army** (`3x` combat strength, one counter to move).
4. **Living Cartography:** Hand-inked painted watercolor/gouache isometric visuals enriched with constant ambient motion (swaying forests, drifting surf, chimney smoke, fluttering banners, road trade carts, and animated clashes).

---

## 2. Core Gameplay Loops

| Loop Cadence | Target Duration | Player Decisions | Primary Reward |
| --- | --- | --- | --- |
| **Micro (Turn)** | 15–45 seconds | Resolve notifications, move scouts/armies, pick city builds, end turn | Immediate map reveal, skirmish outcome, or completed building |
| **Meso (Expansion)** | 5–10 turns | Found frontier city, claim strategic/luxury resource, merge an Army, rush a Wonder | Border push, new unit tier unlocked, or city power spike |
| **Macro (Era Pivot)** | 25–40 turns | Cross into Medieval/Industrial/Modern era, switch government, unlock era civ bonus | Obsolete old units, reshape diplomacy, unlock next resource tier |
| **Meta (Victory Race)** | 120–200 turns | Commit to Domination, Tech, Economic, or Cultural win while disrupting rivals | Tense endgame countdown and clear victory screen |

---

## 3. World Map & Isometric Square Grid

- **Grid Geometry:** Classic **2:1 isometric diamond square grid** (8-directional movement: orthogonal + diagonal, matching classic Civ III / Civ Rev 2 feel).
- **Map Sizes:**
  - **Duel / Quick:** `28 x 28` squares.
  - **Standard (Default):** `36 x 36` squares (6 civilizations by default, ~120–200 turns).
  - **Large:** `44 x 44` squares.
- **Horizontal Wrap:** East-West cylindrical wrapping (`x` wraps modulo `width`); North-South polar caps are impassable ice/tundra borders.
- **Visibility States:** `UNEXPLORED` (parchment/ink cloud fog), `EXPLORED` (muted sepia tint showing last known terrain/cities), `VISIBLE` (full color + live unit animations).

### Terrain & Base Yields

| Terrain | Food | Prod | Trade | Move Cost | Defense Bonus | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Grassland** | 2 | 0 | 1 | 1 | +0% | Prime city growth terrain |
| **Plains** | 1 | 1 | 1 | 1 | +0% | Mounted units and tanks gain +25% attack into plains |
| **Forest** | 1 | 2 | 0 | 2 | +20% | Strong early production & ambush cover |
| **Hills** | 0 | 2 | 1 | 2 | +25% | Mines & defensive chokepoints |
| **Desert** | 0 | 1 | 1 | 1 | +0% | Hosts Oil, Gold, and Oasis (+2 Food) |
| **Tundra** | 1 | 1 | 0 | 1 | +0% | Polar fringes; hosts Fur and Oil |
| **Mountains** | 0 | 0 | 0 | Riflemen and Infantry spend their remaining movement to enter. Aircraft fly over. | — | Natural borders with nearby Iron/Coal |
| **Coast** | 1 | 0 | 2 | 1 (Naval) | +5% | Sheltered water for naval defenders |
| **Ocean** | 0 | 0 | 1 | 1 (Deep Naval) | +0% | Ships can cross after Ancient Celestial Navigation |

- **Rivers:** Run along tile edges (or river-overlay tiles), granting `+1 Trade` to adjacent land tiles and fresh water (no Aqueduct needed for size > 6).

---

## 4. Cities, Economy & Zero-Worker Automation

### City Radius & Cultural Borders

- **Level 1 (Founded, Culture 0):** Works the `3 x 3` ring (9 tiles, including center).
- **Level 2 (Culture 20):** Expands to the classic `21-tile` fat cross (5x5 minus the 4 corners).
- **Level 3+ (Culture 100 / 300 / 800):** Borders expand outward by `+1` tile ring per level for territory control, resource claiming, and Civ III-style cultural pressure on rival frontier cities.

### Zero-Worker Tile Upgrades

Players never build or move Worker units. Instead, tiles improve automatically through three clean mechanisms:

1. **Passive Building Upgrades:** Completing a city building immediately upgrades all matching worked tiles in that city's radius (e.g., **Granary** grants `+1 Food` on Grassland/Plains; **Workshop** grants `+1 Prod` on Hills/Forests; **Harbor** grants `+1 Food, +1 Trade` on Coast).
2. **Supply and trade roads.** Owned, revealed strategic and luxury resources enter supply when reachable from a friendly city. Roads develop through caravan traffic. Currency unlocks one caravan slot plus another for every six empire citizens. Each trip follows surveyed land to a city within twelve steps and lays permanent road links. Completing a domestic circuit delivers food to its home city. International circuits pay both parties in gold.
3. **City Focus Presets:** Each city has 4 one-click citizen auto-assign presets (**Balanced**, **Food Growth**, **Production**, **Trade**) plus optional manual tile-lock toggles for players who want to optimize.

### Gold and Science

Cities earn Gold from worked tiles and trading buildings. The treasury pays building upkeep, rush purchases, and diplomatic expenses. The Top Bar shows the treasury and net Gold per turn.

Every citizen generates one Science per turn, and the capital's Palace adds two. Libraries, Universities, Research Labs, and civilization bonuses increase Science. Research continues even when the treasury is empty.

---

## 5. Unit Stacking, Armies & Combat (Civ Rev 2 Style)

- **Stacking Rule:** Outside cities each tile holds one military unit; civilians may travel with a military escort, and cities may garrison several units. A group with an escort can **Move Together**.
- **3-Unit Army Merging:** When 3 identical combat units occupy the same tile, a prominent **Form Army** action appears. Merging consumes the 3 units into a single **Army** counter with:
  - `2x` Base Attack and Defense and a larger health pool (`BALANCE.combat.armyMultiplier`).
  - Combined promotion inheritance (the average veteran tier of the 3 units).
  - Full heal on formation and distinct triple-banner visual presentation on the map.
- **Combat Resolution:** When attacking a stacked tile, the defender with the highest effective Defense automatically defends first. Attacking displays a live pre-combat preview showing **Attacker Effective Strength**, **Defender Effective Strength**, **Modifiers**, and **Estimated Win %**.
- **Defensive position:** Terrain, Fortify (+25%) and a garrisoned Archer (+10%) share a +50% defensive strength ceiling. A capital's palace guard (+15%) and City Walls (+50%) apply on top of that ceiling.
- **Veterancy & Promotions:** Winning 2 combats promotes a unit to **Veteran** (`+25%` strength). Winning 5 combats promotes to **Elite** (`+50%` strength). Values live in `packages/content/data/balance.json`.

### Core Unit Roster

| Unit | Era | Unlock Tech | Atk | Def | Move | Cost | Req. Resource | Role / Special |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Settler** | Ancient | None | 0 | 1 | 2 | 40 | None | Founds a new city (consumes unit; requires Pop >= 2) |
| **Warrior** | Ancient | None | 1 | 1 | 1 | 15 | None | Early defender and escort for settlers |
| **Scout** | Ancient | None | 0 | 1 | 3 | 12 | None | Frontier exploration, +1 sight on all terrain |
| **Archer** | Ancient | Bronze Working | 1 | 2 | 1 | 20 | None | Fires up to 2 tiles for 2 HP on hit, without moving or taking return damage. Early city garrison (`+5%` city defense). |
| **Horseman** | Ancient | Horseback Riding | 2 | 1 | 2 | 25 | Horses | Fast raider with mounted withdrawal at 1 HP |
| **Legion / Swordsman** | Ancient | Iron Working | 3 | 2 | 1 | 30 | Iron | Heavy ancient assault infantry |
| **Galley** | Ancient | Alphabet | 1 | 1 | 3 | 30 | None | Coastal transport, then ocean after Celestial Navigation (carries 2 land units/armies) |
| **Pikeman** | Medieval | Feudalism | 1 | 4 | 1 | 35 | None | Anti-cavalry (`+50%` vs. Mounted) |
| **Knight** | Medieval | Chivalry | 4 | 2 | 2 | 45 | Horses + Iron | Premier medieval shock army |
| **Catapult** | Medieval | Mathematics | 4 | 1 | 1 | 40 | None | Siege (`+100%` vs. Walled Cities) |
| **Caravel** | Medieval | Navigation | 2 | 2 | 4 | 45 | None | Crosses Ocean; carries 3 units |
| **Musketman** | Industrial | Gunpowder | 4 | 5 | 1 | 55 | Saltpeter | Line infantry; ignores medieval walls |
| **Cannon** | Industrial | Metallurgy | 6 | 2 | 1 | 60 | Iron + Saltpeter | Heavy siege (`+100%` vs. Cities) |
| **Rifleman** | Industrial | Rifling | 6 | 7 | 1 | 70 | None | Versatile industrial infantry |
| **Ironclad / Cruiser** | Industrial | Steam Power | 7 | 7 | 4 | 80 | Coal | Naval bombardment (`+2` support to coastal attacks) |
| **Infantry** | Modern | Mass Production | 8 | 10 | 1 | 90 | None | Modern defensive backbone |
| **Tank** | Modern | Combustion | 12 | 8 | 3 | 110 | Oil | Blitz (attacks twice per turn) |
| **Artillery** | Modern | Industrialization | 10 | 3 | 2 | 95 | Oil | Long-range city buster |
| **Fighter / Bomber** | Modern | Flight | 10 | 6 | 6 | 100 | Oil | Air superiority / strike from cities or Carriers |

---

## 6. Strategic, Luxury & Bonus Resources (Civ III Inspired)

Following [Civilization III's three-tier resource design](https://civfanatics.com/civ3/civilopedia/resources/):

- **Strategic Resources (Unit & Tech Gates):**
  - **Horses** (Horseback Riding): Unlocks Horsemen, Knights.
  - **Iron** (Iron Working): Unlocks Swordsmen, Knights, Cannons.
  - **Saltpeter** (Gunpowder): Unlocks Musketmen, Cannons.
  - **Coal** (Steam Power): Unlocks Cruisers and supplies commissioned railway construction and freight. A paved caravan route can be upgraded from the city Trade ledger after Railroads. Crews lay one tile per turn for 8 gold. Connected rail carries troops six tiles per movement point.
  - **Oil** (Combustion): Unlocks Tanks, Artillery, Aircraft.
- **Luxury Resources (Empire Happiness & Trade):** Spices, Silk, Gems, Wine, Dye, Ivory. Each unique luxury connected grants `+1 Happiness` across all connected cities; excess copies can be traded to AI civilizations for Gold per turn or missing Strategic resources.
- **Bonus Resources (Local Tile Boosts):** Wheat (`+2 Food`), Cattle (`+1 Food, +1 Prod`), Fish (`+2 Food`), Gold Ore (`+3 Trade`), Stone (`+2 Prod`).

---

## 7. Technology Tree (37 Technologies Across Four Eras)

Every technology unlocks at least one visible map, unit, building, or rule change. Every new civilization begins under local rule. Code of Laws unlocks three Ancient governments; Monarchy, Democracy and Radio each unlock four. Each choice favors gold, production, science or culture at a cost to another yield per city. From the Medieval era on, each government also carries a perk suited to one victory path. Adoption is voluntary. A change replaces the previous effects and earlier unlocked governments remain available.

| Era | Technologies | Key Unlocks |
| --- | --- | --- |
| **1. Ancient** | Pottery, Bronze Working, Alphabet, Masonry, Horseback Riding, Writing, Celestial Navigation, Iron Working, Mathematics, Code of Laws | Granary, Archers, Galleys, City Walls, Horsemen, Library, deep ocean travel, Swordsmen + Iron, Catapults, Courthouse + 3 Ancient governments |
| **2. Medieval** | Currency, Monarchy, Feudalism, Construction, Chivalry, Engineering, Navigation, University, Banking | Market, 4 Medieval governments, Pikemen, Aqueduct, Knights, Trade on roaded river tiles, Caravels and independent coastal embarkation, University, Bank |
| **3. Industrial** | Gunpowder, Metallurgy, Economics, Democracy, Steam Power, Rifling, Industrialization, Medicine, Railroads | Musketmen + Saltpeter, Cannons, Adam Smith's Trading Co., 4 Industrial governments, Cruisers + Coal, Riflemen, Factory + Artillery, Hospital, Rail network |
| **4. Modern** | Combustion, Electricity, Flight, Mass Production, Radio, Nuclear Power, Rocketry, Computers, Space Flight | Tanks + Oil, Power Plant, Aircraft, Infantry, Broadcast Tower + 4 Modern governments, Nuclear Plant, Apollo Program, Research Lab, Spaceship Victory parts |

---

## 8. Launch Civilizations (6 Distinct Playstyles)

Each civilization has **1 Always-On Trait** plus **4 Era Bonuses** (Ancient, Medieval, Industrial, Modern), echoing [Civ Rev 2's era-progression feel](https://civilization.2k.com/civ-revolution-2/):

| Civilization | Always-On Identity | Ancient | Medieval | Industrial | Modern |
| --- | --- | --- | --- | --- | --- |
| **Rome** | `+1` Culture in Capital | Free Writing | `+1` Attack for Legions/Armies | `+4` Prod in cities with Factories | `+2` Attack for Armies |
| **Egypt** | Starts with 1 random Ancient Wonder | `+1` Food on Desert/River | `+1` Trade on Plains | `+2` Culture per Temple | `+20%` empire culture output |
| **Greece** | Starts with Alphabet; extra Great People | `+1` Science on Coast | `+1` Defense for Pikemen | Libraries cost 50% less | `+25%` Science in all cities |
| **Mongolia** | 60% chance for an eligible captured camp to join as a city | `+1` Move for Horsemen | `+2` Attack for Knights | `+50%` Gold from conquered cities | `+1` Move for Tanks |
| **England** | `+1` Move for all Naval units | `+1` Defense for Archers | Half-cost Navigation (also when entering Medieval) | `+1` Naval Combat Support | `+2` Gold from Coastal tiles |
| **America** | Starts with a Great Person; faster Settlers | `+1.5%` Gold interest/turn on the first 6,000 Gold | `+1` Food on Plains | `+50%` Factory output | Rush-buying units costs 25% less |

Capturing a camp earns 25 gold. When at least three tiles from every city, it can become a one-population town. Mongolia can gain several towns this way. Every other civilization has a 1% chance per eligible camp until it gains one camp town that game. A separate possible outcome gives 12 science alongside the gold.

---

## 9. Four Explicit Victory Conditions

All four victory clocks are visible in a top-right **Victory Progress** drawer for every civilization:

1. **Domination Victory:** End your turn controlling **every original capital on the map but two** (every one in a game of four or fewer civilizations; `balance.json` `conquest`). Ordinary towns do not block victory. A surviving rival still seeking its first settlement keeps the campaign in play.
2. **Technology Victory:** Build the **Apollo Program** (Rocketry), then the **4 Spaceship Modules** as their technologies arrive (Fuel and Propulsion with Rocketry, Habitat with Computers, Life Support with Space Flight), and launch from your original capital once Space Flight is researched. Launching starts an 8-turn arrival countdown; the ship lands only while its owner holds the original capital, so a captured capital holds it in orbit until it is retaken.
3. **Economic Victory:** Amass **15,000 Gold** and construct the **World Bank** in your capital. Rivals are alerted when construction begins. The Bank needs eight funded turns. A treasury shortfall pauses construction, and replenishing the treasury resumes it. Replacing the order resets its progress.
4. **Cultural Victory:** Accumulate **15 Cultural Milestones** (Wonders built + Great People earned + Cities culturally flipped) and construct the **United Nations** Wonder.

---

## 10. Visual Direction & Living Cartography (Animation Spec)

Locked art direction: **Hand-Inked Painted Cartography**—2:1 isometric watercolor/gouache tiles with crisp dark ink outlines, warm sunlit readability, and rich environmental animation so the map feels alive even while you think.

For city screens and new illustrations, use the [main menu coastal painting](../apps/web/public/assets/title/chart.webp) as the color and brushwork reference. Draw on the everyday detail of the *Frog and Toad* books. Lay in open watercolor washes of warm paper, olive, clay red, and muted teal. Give nearby rooflines, tools, and boat silhouettes a crisp painted edge. Use a few fine brown strokes for joints, rigging, and faces, and let distant hills soften into the paper. Check silhouettes at the size they appear in the game.

Draw the High Council as small, quick character sketches on warm paper. Use a few broken brown lines and flat washes. Give each advisor a gesture that reads at phone size: the captain braces her shield, the naturalist leans over a fern, the merchant weighs two samples, the envoy offers a sealed letter, and the town elder cups a hand to listen. See the [council portraits in play](verification/advisor-portraits/council-1280.jpg).

### Mandatory Animated Map Details (v1)

| Layer | Animated Detail | Implementation Method |
| --- | --- | --- |
| **Water & Coast** | Gentle shoreline foam waves, subtle sunlit water glints | 4-frame looping tile spritesheet + staggered phase offset per tile |
| **Forests & Fields** | Subtle wind sway on tree canopies and wheat fields | Gentle vertex/skew sine-wave shader or 3-frame spritesheet |
| **Cities** | Rising chimney smoke curls, fluttering city flags, harbor boats bobbing | Lightweight PixiJS particle emitter (smoke) + 4-frame flag sprites |
| **Resources & Trade** | Trade carts follow their assigned city routes | Position and facing follow the caravan's current leg. The road grows with each new segment traveled. |
| **Units & Armies** | Idle breathing/banner flutter, smooth tile-to-tile march tween, clash dust & sparks | 4-frame idle/walk spritesheets + short 350ms combat FX burst |
| **Fog of War** | Soft drifting parchment-cloud edges lifting smoothly when scouts reveal tiles | Alpha-blended cloud sprite layer with tweened reveal |
