# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

The bench plays games in parallel worker processes, one per physical core by default
(`--jobs N` overrides; `--jobs 1` runs serially). Games are independent and seeded, so the
merged result is identical to a serial run; only the timing figures vary. Progress lines go
to stderr and the JSON report to stdout. A 50-game gate takes about 40 seconds on a 12-core
machine.

## Player-experience & bounded-counterplay tuning (`v2.7.3`)

Follow-up pass driven by the full `sim-bench-human` suite on `v2.7.2`:
- **Smaller-map Economic scaling & difficulty handicap (`packages/sim-core/src/systems/standing.ts`, `packages/content/data/balance.json`):** added `standingTarget(state)` (scales down on <6 civ maps while staying `4,550` on 6+ civs), applied `campaignHandicap` to `standingBreakdown` (zero change on Prince; restores Settler yield bonus on Standing), and enabled 1 branch slack on 4+ civ maps (`branch.slack.small: 1`).
- **Bounded branch counterplay (`packages/sim-core/src/systems/diplomacy.ts`, `packages/sim-core/src/ai/utilityAI.ts`, `packages/sim-core/src/ai/warPlanning.ts`):** prevented expelling an ally's World Bank branch, capped `CLOSE_BRANCH` to once per host court (matching bounded embargo/UN-veto caps), limited emergency branch-race coalition wars to `remaining <= 1`, and added Settler war restraint (`-3` in `warDesire`).
- **Economic-vs-Tech timing alignment (`packages/content/data/balance.json`, `packages/content/data/techs.json`):** set `branch.openTurns: 8`, `research.spaceshipFlightTurns: 9`, trimmed late Space Race tech costs (`rocketry: 1,650`, `computers: 1,350`, `space_flight: 2,500`), and fixed stale/eliminated `RESPOND_DIPLOMACY_OFFER` handling in `packages/sim-core/bench.ts`.
- **300-game AI parity (`seed 5000` [200] + `seed 7000` [100], `300/300` resolved, `0` rejected orders, both `targets.passed: true`):**
  - **Paths (3.0pp spread):** Domination **26.7%** (med T140), Economic **25.0%** (med T134), Cultural **24.7%** (med T153), Tech **23.7%** (med T164).
  - **Civs (6.3pp spread):** Egypt **20.0%**, Rome **18.0%**, Mongolia **16.7%**, America **16.0%**, England **15.7%**, Greece **13.7%**.
- **Human proxy suite (`sim-bench-human`, 3.5–6.6 ms/turn, `0` `MOVE_UNIT` rejections):** all Prince & King win rates pass — `Prince Economist` **13%** (med T138), `Prince Scholar` **10%** (up from 4%, med T158), `Prince Balanced` **15%** (up from 8%, med T155), `Prince Adaptive` **13%**, `Prince Exploiter` **17%**, `Prince Rusher` **57%**, `King Adaptive` **21%**; `Settler Scholar` **100%**, `Settler Balanced` **90%**, `Settler Rusher` **80%**, `Settler Economist` **20%** (up from 0%, 100% reaching World Bank charter by median T96).

## Tight asymmetric parity tuning (`v2.7.2`)

Follow-up asymmetric parity pass tightening civilization and victory-path spread to ~5pp across 300 rotated AI-only games (`seed 5000` [200] + `seed 7000` [100]) while keeping each civilization's playstyle distinct:
- **Asymmetric civilization levers (`packages/content/data/civs.json`, `packages/content/src/schemas.ts`, `packages/sim-core/src/systems/borders.ts`, `packages/sim-core/src/systems/economy.ts`):**
  - **Greece:** `libraryCulture: 1` (+1 Culture in Libraries), `pikemanDefense: 2`, `modernScience: 0.12`, `greatPersonThreshold: 170` — defensive Tech + Cultural scholar.
  - **England:** `archerDefense: 2`, `medievalPlainsFood: 1`, `factoryProduction: 3`, `standingPercent: 1.45` — defensive maritime/industrial World Bank powerhouse.
  - **America:** `interest` stacks with Banking (`1.5% + 1.0% = 2.5%` on first 6,000g), `standingPercent: 0.75`, balanced infrastructure/military — industrial/financial hybrid.
  - **Mongolia:** `mongolSettlementChance: 0.21`, lower non-military infrastructure (`0.82`) — pure steppe conqueror.
  - **Rome:** trimmed `modernArmyAttack` `2 → 1`, removed `settlerProduction` bonus, `military: 1.05`, `expansion: 0.98`.
  - **Egypt:** removed `modernCulture: 0.05`, `infrastructure: 0.95` (retains starting Ancient Wonder + Nile floodplains).
- **Pacing & AI move hygiene (`packages/content/data/balance.json`, `packages/sim-core/src/ai/utilityAI.ts`):** `standing.target` `4,150 → 4,550`, `branch.baseGold` `850 → 825`, `culture.greatPersonStep` `26 → 27`, `research.spaceshipFlightTurns` `9 → 7`; guarded newly-revealed same-turn `step0` blocks in `utilityAI.ts`.

| Victory Path (AI-only rotated) | `v2.7.1` Pooled (294 res.) | `v2.7.2` (`seed 5000`, 200 res.) | `v2.7.2` (`seed 7000`, 100 res.) | `v2.7.2` Pooled (300 res.) |
|---|---:|---:|---:|---:|
| Tech | 26.9% (79) | **27.0%** (54, med T169) | **29.0%** (29, med T162) | **27.7%** (83, med T166) |
| Economic | 18.4% (54) | **27.5%** (55, med T129) | **21.0%** (21, med T131) | **25.3%** (76, med T130) |
| Domination | 29.6% (87) | **25.0%** (50, med T142) | **24.0%** (24, med T139) | **24.7%** (74, med T141) |
| Cultural | 25.2% (74) | **20.5%** (41, med T153) | **26.0%** (26, med T158) | **22.3%** (67, med T153) |
| **Max − Min Spread** | **11.2pp** | **7.0pp** | **8.0pp** | **5.3pp** |

| Civilization (AI-only rotated) | `v2.7.1` Pooled (294 res.) | `v2.7.2` (`seed 5000`, 200 res.) | `v2.7.2` (`seed 7000`, 100 res.) | `v2.7.2` Pooled (300 res.) |
|---|---:|---:|---:|---:|
| Rome | 20.1% (59) | **23.5%** (47) | **13.0%** (13) | **20.0%** (60) |
| Mongolia | 22.8% (67) | **14.5%** (29) | **24.0%** (24) | **17.7%** (53) |
| Egypt | 18.4% (54) | **17.0%** (34) | **18.0%** (18) | **17.3%** (52) |
| England | 11.6% (34) | **16.0%** (32) | **13.0%** (13) | **15.0%** (45) |
| America | 13.9% (41) | **13.0%** (26) | **19.0%** (19) | **15.0%** (45) |
| Greece | 13.3% (39) | **16.0%** (32) | **13.0%** (13) | **15.0%** (45) |
| **Max − Min Spread** | **11.2pp** | **10.5pp** | **11.0pp** | **5.0pp** |

- **Gates & tension (`seed 5000` / `seed 7000`):** both pass `targets.passed: true` (`0` outcome/behavior failures), **0 rejected orders** across all 300 games, `300/300` resolved, `medianAnyWin` T150 / T153, `averageAiTurnMs` 5.80 ms / 5.89 ms, lead changes 7.21 / 7.22 per game, photo-finish 38% / 46%, comebacks 31% / 28%.
- **Prince economist funnel (48 games, `seed 2026`):** **17%** win rate (8/48), 47.9% reaching World Bank charter (median T127), **0 rejected orders**.

## Civilization & victory-path parity tuning (`v2.7.1`)

Root-cause parity pass targeting an all-AI toss-up (no dominant civ or victory path):
- **AI projection & timing:** fixed `projectedFinish().economic` in `packages/sim-core/src/ai/victoryPlan.ts` (added a committed Standing-rate floor and removed pre-charter/branch gold double-counting), lowered the AI UN build threshold from 10 to 7 cultural milestones, and guarded stale same-turn field-1UPT `MOVE_UNIT` collisions plus unseen foreign cities/camps in `packages/sim-core/src/ai/utilityAI.ts`.
- **Pacing (`packages/content/data/balance.json`):** `standing.target` 3,400 → 4,150, `branch.baseGold` 750 → 850, `branch.openTurns` 5 → 6, `culture.milestoneTarget` 16 → 14, `culture.greatPersonStep` 35 → 26, `culture.achievementMilestones` 3 → 2, `research.spaceshipFlightTurns` 8 → 9, `barbarians.mongolSettlementChance` 0.60 → 0.22.
- **Civilization parity (`packages/content/data/civs.json` + `standingPercent`):** trimmed Egypt's plains-trade/temple snowball and Rome's industrial factory bonus; lifted England (Alphabet start, coastal science, library/university bonus, capital culture, plains trade, +60% Economic Standing) and America (Masonry start, library/university bonus, faster Great People, industrial temple culture, +45% Economic Standing, balanced expansion/infrastructure personality); diversified Cultural wins across all 6 civs.

| Victory Path (AI-only rotated) | `v2.7.0` (`seed 5000`, 196 res.) | `v2.7.1` (`seed 5000`, 194 res.) | `v2.7.1` (`seed 7000`, 100 res.) | `v2.7.1` Pooled (294 res.) |
|---|---:|---:|---:|---:|
| Domination | 41.8% (82) | **28.9%** (56, med T146) | **31.0%** (31, med T143) | **29.6%** (87) |
| Tech | 26.5% (52) | **26.8%** (52, med T170) | **27.0%** (27, med T160) | **26.9%** (79) |
| Cultural | 14.3% (28) | **26.8%** (52, med T157) | **22.0%** (22, med T150) | **25.2%** (74) |
| Economic | 17.3% (34) | **17.5%** (34, med T135) | **20.0%** (20, med T133) | **18.4%** (54) |

| Civilization (AI-only rotated) | `v2.7.0` (`seed 5000`, 196 res.) | `v2.7.1` (`seed 5000`, 194 res.) | `v2.7.1` (`seed 7000`, 100 res.) | `v2.7.1` Pooled (294 res.) |
|---|---:|---:|---:|---:|
| Mongolia | 25.5% (50) | **23.2%** (45) | **22.0%** (22) | **22.8%** (67) |
| Rome | 36.7% (72) | **20.6%** (40) | **19.0%** (19) | **20.1%** (59) |
| Egypt | 14.8% (29) | **19.6%** (38) | **16.0%** (16) | **18.4%** (54) |
| America | 6.1% (12) | **11.9%** (23) | **18.0%** (18) | **13.9%** (41) |
| Greece | 13.8% (27) | **13.4%** (26) | **13.0%** (13) | **13.3%** (39) |
| England | 3.1% (6) | **11.3%** (22) | **12.0%** (12) | **11.6%** (34) |

- **Gates & tension (`seed 5000` / `seed 7000`):** both pass `targets.passed: true` (`0` outcome/behavior failures), **0 rejected orders**, `medianAnyWin` T157 / T150, `averageAiTurnMs` 7.38 ms / 5.78 ms, lead changes 8.53/game, photo-finish 48.5%, stopped victories 3.38/game, coalition wars 1.97/game. All 6 civs win Cultural (`seed 5000`: Egypt 36, Greece 7, America 3, Rome 3, Mongolia 2, England 1).
- **Prince economist funnel (48 games, `seed 2026`):** **19%** win rate (9/48), 56.3% reaching World Bank charter (median T136), **0 rejected orders**.

## Economic victory redesign · build then spend (`v2.7.0`)

Replaced the 15,000-gold hoard goal and 8 funded turns with **Economic Standing** (`target: 3,400` from foreign/domestic trade routes, distinct partner bonus, distinct luxury/strategic resources, rail-connected coal-powered Factory cities, Markets, and Banks), a per-civilization **World Bank** capital wonder charter (`cost: 220`), and permanent **World Bank branches** in rival capitals (`baseGold: 750`, `+100/known city`, opinion/alliance discounts, hostility/embargo surcharges, `openTurns: 5`, capped embargo delay `maxDelayTurns: 6`, `CLOSE_BRANCH` expel of opening branches, and `liftEmbargo` trade deal terms).

| Measure | Before (`v2.6.1`) | After (`v2.7.0`) | Target | Status |
|---|---:|---:|---:|---|
| Locked economist, Prince 6-civ (96 games, seeds 2026 & 7000) | 4–6% (0/96 banks) | **15.6%** (15/96; 12.5% / 18.8%) | 10–15% | Pass |
| Economist funnel: charter reached | 0% | **57.3%** (median T130–134) | ≥ 30% | Pass |
| AI-only rotated 200 games (seeds 5000–5199): economic share | 23.6% | **17.3%** (34/196) | 15–35% | Pass |
| AI-only 200-game outcome & behavior gate | Pass | **Pass** (`0` failures) | Pass | Pass |
| Tension (lead changes / photo finish / stopped victories / coalition wars) | 7.28 / 52.3% / 2.19 / 2.26 | **7.87 / 49.0% / 2.31 / 1.87** | ≥3 / ≥40% / ≥0.5 / 1–3 | Pass |
| Rejected orders / average AI turn | 0 / 5.70 ms | **0 / 6.39 ms** | 0 / < 10 ms | Pass |

## Push-and-pull tension baseline & `v2.6.0` results (seeds 5000–5199)

200 rotated AI-only games (6 civs, Prince, Continents 44×28):

| Metric | `v2.5.0` Baseline | `v2.6.0` Push-and-Pull | Target | Status |
|---|---:|---:|---:|---|
| Lead changes (after T80) | 6.40 / game | **7.28 / game** | ≥ 3 | Pass |
| Turn-100 leader wins (score / race) | 53.0% / 48.0% | **51.8% / 47.2%** | 35–55% | Pass |
| Photo finish (runner-up ≤ 10 turns) | 39.5% | **52.3%** | ≥ 40% | Pass |
| **Stopped victories** | **0.01 / game** | **2.19 / game** | **≥ 0.5** | Pass |
| Comebacks (score / race) | 23.0% / 20.0% | **23.1% / 22.6%** | 10–25% | Pass (Phase 7 not needed) |
| Coalition wars | 1.66 / game | **2.26 / game** | 1–3 | Pass |
| Victory paths (dom / tech / econ / cult) | 27 / 22.5 / 29 / 21.5% | **29.6 / 30.2 / 23.6 / 16.6%** | 15–35% each | Pass |
| Rejected orders / AI turn | 0 / 5.17 ms | **0 / 5.70 ms** | 0 / < 10 ms | Pass |

**Rusher proxy (40 games, Prince, 4-civ Frontier 36×36):** switching the rusher proxy to the shared domination planner (`runAiTurn(state, undefined, { plan: 'domination', peaceful: false })`) lifted its win rate to **40%** (16/40, 100% domination, 0 rejected orders; target 25–45%), cut cities lost from 2.4 to 1.13/game, and brought Egypt's 4-civ Frontier wins down from 19/40 to 10/40 without any Egypt nerf.

## Adaptive AI and Phase B tuning

**Adaptive AI.** Each court now projects how many turns every victory path would take: research, production across its best cities, compounding yield growth, the great-person pool, wonders, city programs and capital captures. It then picks the fastest path, weighted slightly toward its leader's style. It keeps its current path unless another is at least 10% faster, and it reacts to a rival it can see winning first, including declaring war on a civ whose ship is in flight. In A/B games (alternate seats keep the old fixed-style planner, `--ab`), the adaptive AI wins 63–64 of 100. Calibration (actual finish ÷ projected) sits between 0.7 and 1.4 for every path. Idle treasuries fell to about 3% of samples, and idle city queues to 0.2%. A 20% switch margin cut path switches by a quarter but narrowed all-AI games to spaceflight (77% of wins), so it stays at 10%.

With every court adaptive, science won 62% of games: every civ found the spaceship to be its fastest path. Trials, 100 rotated games each (seeds 2026–2125) unless noted:

| Trial | Change | Cultural / tech / economic / domination | Notes |
|---|---|---|---|
| Baseline | adaptive AI, 10% margin | 20 / 62 / 13 / 5 | Rome 32 wins (28 by science) |
| R | Rome's modern perk: half-price wonders (only Apollo, the UN and modules qualify) becomes +2 Army attack | no change in tech share | Rome's lead is cities, not the discount; **kept** for theme |
| M | modules 140 production (was 85), Apollo 200 (was 125) | 16 / 61 / 17 / 6 | production is not the bottleneck; **kept** |
| F | Rome's factory bonus +2 (was +4) | identical to M | reverted |
| T125 | era-4 research costs +25% | 29 / 29 / 38 / 4 | economic overshoots |
| F8 | spaceship flight 8 turns (was 5) | 29 / 48 / 20 / 3 | |
| T115 + F8 | era-4 research +15%, 8-turn flight | 33 / 28 / 36 / 3 | **kept** |
| + Settler rush | the AI spends spare gold to finish a Settler already under way | 29 / 28 / 34 / 9 | England 9 → 14 wins; **kept** |
| 200 games, seeds 5000–5199 | the above | 28 / 35 / 32 / 5 | Egypt 32.5% of wins |
| E | Egypt without temple and modern culture perks | 27 / 34 / 33 / 6.5 | Egypt 65 → 60 wins; reverted |
| D | six-civ domination needs 4 of 6 original capitals (`conquest.sparedCapitals` 2) | 21.5 / 22.5 / 29 / 27 | **kept**; civ wins 11.5–27.5% |

**Human seat.** The nightly human suite (20–24 games per Prince cell) after these changes: economist 17%, scholar 13%, balanced 13%, adaptive 10%, King adaptive 8%. The economist and balanced cells were at the 8% floor before. The Prince rusher (Rome, four civilizations, Frontier) wins 1 of 20 against a 10% floor. In 80-game runs (seeds 7000–7079) it wins 7 at the end of the adaptive-AI work and 5 after Phase B. The cell was already under its floor, and the 20-game gate had passed on luck. A trial requiring two-thirds of capitals at every game size (3 of 4 with four civilizations) left the rusher at 6% and handed the AI conquerors 54 of 80 four-civ games, so smaller games still need every capital. The rusher proxy loses 2.4 cities a game and trails in research by turn 100. That is a script weakness, not a balance signal. Egypt wins 33–39 of 80 four-civ Frontier games.

The 8-turn flight matches the 8-turn World Bank, giving rivals and the player the same warning for both late-game wins. With all changes, the median win comes on turn 153, and no civilization takes more than 27.5% of wins.

## Economic victory retune · 15,000 gold, eight-turn World Bank

A player reported England winning economically. 100 rotated reference games on the round-out build (seeds 2026–2125) showed economic victory was not early (median turn 153, the same as cultural) but over-represented: 38 of 99 wins, with England winning only economically (15 of 15) and America mostly so (19 of 23). Trials, 100 rotated games each:

| Trial | Gold goal | Investment cap | World Bank turns | Economic / cultural / domination / spaceflight | Unresolved | Median win | Economic median |
|---|---|---|---|---|---|---|---|
| Baseline | 11,000 | 20% | 5 | 38 / 25 / 22 / 14 | 1 | 153 | 153 |
| A | 10,000 | 10% | 8 | 47 / 20 / 20 / 12 | 1 | 154 | 157 |
| B | 15,000 | 20% | 8 | 20 / 27 / 26 / 21 | 6 | 163 | 179 |
| B6, B7 | 15,000 | 20% | 6, 7 | identical to B | 6 | 163 | 177–178 |

A lower goal outweighed a smaller investment credit. The bank timer made no difference to who won: a court that reaches the goal is rarely stopped inside the window. **Kept B** with eight turns, the longest warning for rivals and the player. Every path now holds 20–27% of wins; England (7 wins) and America (16) still win economically, now later than the other paths.

Investment cap trials at 15,000 (20%, 30%, 40%) produced identical games: AI courts never invest enough to reach even the 3,000-gold cap, so the cap is not a balance lever and stays at 20%. The Prince economist cell wins 4 of 48 games (8%), the same rate as main at 11,000 (2 of 24). The nightly 24-game Prince economist and balanced cells sit on their 8% floor (2 of 24) before and after this change, so a single game decides whether they pass.

## Balance pass baseline · after v2.0.13

**Player profiles at computer-court strength.** The old economist, scholar and balanced proxies settled four or five cities and kept one defender per city. On ten Prince maps the balanced proxy lost every city in six games, while the AI playing Rome from the same seat held 6 to 22 cities and won two. The three peaceful profiles now answer diplomacy as a player would and hand every other decision to the AI held to their victory path (`runAiTurn(state, undefined, { plan })`). The rusher and exploiter keep their scripts.

**Prince target.** Prince is an even match, so a six-court game gives an equally skilled player about one win in six. The peaceful Prince cells now run 20 games each with a 15% floor. Each cell reports a 95% Wilson interval. Whether real players win more often than that depends on outplaying the AI and is checked in playtests.

| Prince, 36×36, six courts, 20 games | Wins | 95% interval |
| --- | ---: | --- |
| Economist | 1 | 0.01–0.24 |
| Scholar | 7 | 0.18–0.57 |
| Balanced cultural | 1 | 0.01–0.24 |

200 rotated reference games (44×28, seeds 2026–2225) resolved 186. Paths: cultural 72, economic 63, spaceflight 40, domination 11. Civilizations: Egypt 66 (35%), America 43, Greece 36, England 18, Mongolia 16, Rome 7. Seats 0–5 won 41, 31, 14, 33, 28 and 39. Every civilization rotates through every seat, so seat 2 winning half its share is a map-position effect.

## City sites · shared survey for AI and player

The AI's site scoring moved into `surveySettleSites` (the 48 reference campaigns replayed identically), and the
same survey now places the player's suggested-site pins. Two new weights in `balance.json` → `settlement`:

| Variant (AI-only at 200 games; human cells at 96) | Paths econ / dom / cult / tech | Economist | Scholar | Balanced |
| --- | --- | ---: | ---: | ---: |
| Before (v2.1.0) | 41 / 27 / 19 / 13% | 0.13 | 0.27 | 0.03 |
| River 4, new resource 6 | 42 / 30 / 20 / 8% (tech too low) | 0.14 | 0.23 | 0.02 |
| **River 2, new resource 3 (kept)** | 42 / 24 / 22 / 12% (seed 2026); 38 / 29 / 15 / 17% (seed 5000) | 0.09 | 0.25 | 0.05 |

The kept weights pass every gate on both seed sets (most-winning civ under 21%, every seat at most 24%, AI turn about 5 ms) and in the
serial `verify:sim` (medians 152–157; maps 158–162). The player cells sit within the noise of a 96-game cell.

## Phase 5 · path parity: government perks, investment, cultural achievements, court intel

**Goal.** Give a player on every peaceful path something to steer toward, not only the scholar. On the
96-game Prince human cells (36×36, six courts), v2.0.15 gave the scholar 0.33 but the economist 0.08
and the balanced cultural player 0.07. AI courts crowd the economic and cultural races, so the player on
those paths has the most rivals to beat.

**Mechanics** (all in `balance.json`, see `docs/02-SYSTEMS-MATH.md`):
- **Court intel.** Rivals read your net worth and milestones only through a delegation or an alliance. Ships, the
  Apollo Program and World Bank construction stay public. Envoys now go to the leader of each race, so the dogpile still forms, but against a leader it has seen.
- **Government perks** (first tried as one-time "path charters", then folded into governments). From the Medieval era on,
  each tier offers one government per victory path, including a new culture government, and its perk applies while it is
  in power. A 10-turn reform period slows switching, a government held 20 turns earns +1 tradition yield, and the science
  and culture perks add +1 in cities of 8+ population.
- **Investment.** Gold spent rushing buildings, on earthworks or on railways counts at 50% toward the economic net worth,
  capped at 20% of the goal. Spending no longer costs progress toward the economic win.
- **Cultural achievements.** Wonder Quarter, Festival Circuit, A Temple in Every Town and On the Airwaves each add a milestone,
  plus one more for the first court to complete it.
- **Tech diffusion** moved into data (`research.diffusionPercent`, `research.diffusionRivals`).

| Variant (human cells at 96 games, AI-only at 200 games) | Economist | Scholar | Balanced | AI-only notes |
| --- | ---: | ---: | ---: | --- |
| Previous release (baseline) | 0.08 | 0.33 | 0.07 | — |
| P1 · first bonus 1, cap 30%, Merchant 15%, Academy 10%, Wonder Quarter 3 | 0.19 | 0.23 | 0.13 | Egypt 33%, cultural 36% |
| E · envoys watch race leaders, first bonus 0 | 0.15 | 0.27 | 0.08 | economic 42% |
| G · economic goal 12,000 | 0.10 | 0.38 | 0.13 | Egypt 32% (reverted) |
| H · first bonus 1, goal 11,000, Merchant 15% | 0.16 | 0.30 | 0.08 | median win turn 149 (fails) |
| **I · H + Martial 10% + milestone target 16 (kept)** | **0.16** | **0.26** | **0.05** | all gates pass; see below |
| J · I with milestone target 15 | 0.18 | 0.24 | 0.07 | 50-game CI rotated median 148 (fails) |
| K3 · I + economic goal 11,500 | — | — | — | CI median 152, but only one court won by two paths (fails) |

I, two 200-game rotated runs (seeds 2026 and 5000): every gate passes, AI turn 7.3 ms. Paths (economic / cultural / tech /
domination) were 40–42 / 22–30 / 14–19 / 16–17%; Egypt won 22–29%. The serial `verify:sim` medians were 153, 150 and 151.
J (milestone target 15) passed at 200 games but its 50-game CI rotated set finished on turn 148, so the extra milestone stays.

**After the switch to government perks and the AI city-site fix (#27)**: human cells at 96 games gave the
economist 0.13, the scholar 0.27 and the balanced player 0.03. The 200-game rotated AI-only run split paths economic 41% /
domination 27% / cultural 19% / tech 13%, and the most-winning civ was America at 22%. Serial `verify:sim` passes every gate (medians
156–158 and 153–160 on the maps, AI turn about 6 ms). AI cities now grow, which strengthens every rival. The Prince player-rate
target (0.30–0.50) remains the Phase 3 tuning goal.

**Reading.** The economist cell more than doubled and the scholar eased from 0.33 toward the field. The balanced cultural
player did not improve (0.05–0.07 against 0.07, inside the noise of a 96-game cell): AI courts pick up achievements as readily as the player does, and two to three cultural rivals
still race the player in most games. The next lever is on the cultural path itself, for example achievements that reward
a choice only a player makes, rather than another flat bonus.

## Phase 4 · fog-honest AI, domination rule, civ spread

**Method.** Every tuning decision is now made on two 200-game rotated runs with different
seed ranges (`--seed 2026` and `--seed 5000`), so a change is not fitted to one set of
maps. Targets: each civilization 10–25% of wins (28% hard), each path 15–40%, each seat
at most 25%, AI turn under 10 ms, and all gates passing.

**Domination rule.** In a game of five or more courts, domination now needs every original
capital but one (`balance.json` → `conquest`). Leading conquerors used to stall on the
last overseas capital while a builder finished first. Four-court games still need every
capital. A stalled conqueror (third era, under a third of the capitals) drops its
Aggressive style bonus and weighs the peaceful paths on merit (`plans`).

**Seat fairness.** Each capital now gets a distinct starting luxury on a ring tile it can
work (a fertile tile is repainted when no ring tile suits any luxury), so no seat starts
without an early happiness source. Seat 0 keeps its nearby ruin and camp; that is a deliberate onboarding
perk for the player seat and is documented here rather than removed.

**Fog-honest AI.** The order-level probe (`onIssue` hook on `runAiTurn`) found that
hidden units changed an AI order in 68 of 511 sampled turns (13%). Every AI decision is
now made from `aiView`: other nations' units only where the court can see them. Orders
still resolve on the real map. After the change, 3 of 511 turns differ, and each is a unit
revealed mid-turn, which the AI may legitimately react to. Opinions of military strength
now use `knownPower`. A court can no longer predict another court's verdict perfectly,
so a refused peace, alliance, tribute, trade or friendship proposal between computer courts
is treated as that court's answer, not as an invalid order.

| Run (400 games, two seed ranges) | Egypt | Greece | America | Mongolia | Rome | England | Paths (dom / tech / econ / cult) | Max seat |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| D1 · domination rule, luxury fix, civ trims | 25% | 23% | 20% | 10.5% | 11% | 10% | 18 / 27 / 30 / 25% | 23% |
| G1 · D1 + fog-honest AI | 28.3% | 23.0% | 17.8% | 10.0% | 12.0% | 8.9% | 18 / 28 / 26 / 28% | 20% |
| **H1 · G1 + Egypt modern culture 10 → 5%, England coast trade 2 → 3 (kept)** | 24.9% | 23.1% | 16.3% | 13.1% | 11.5% | 11.0% | 18 / 29 / 28 / 25% | 22% |

All gates pass on both ranges (AI turn 5.0–7.0 ms).

**Committed peaceful players.** Under fog the path-locked human cells (48 games each,
`--player each`) split sharply: scholar 38%, economist 6%, balanced (culture) 8%. A
diagnosis probe followed a peaceful court locked to each plan. Economic courts researched
Economics by turn 74 on average but held only about 3,000 gold at turn 150, and just 8 of
48 ever reached the goal (7 of those won). Cultural courts averaged 4.5 milestones at turn
150. Levers that did not help, each reverted:

| Trial | Change | Economist | Balanced | Note |
| --- | --- | ---: | ---: | --- |
| I1 | economic goal 11,000 → 9,000 | 6% | — | AI economic wins in those games rose 13 → 22: a lower goal helps gold civs, not the player |
| J1 | economist proxy keeps its bank reserve instead of buying peace | 6% | — | proxy-only; kept, since the AI's economic plan already protects its reserve |
| K1 | Trade Fair 72 → 96 gold, Festival rest 6 → 4 turns | 6% | — | stopped early |

**The cause was an AI rule.** A court let only one of its cities run a venue program (Trade
Fair, Festival of Arts, Symposium) at a time, although each program uses its own city's
venue and cooldown. Economic and cultural plans finish on these programs; science does not
(symposia are only its last push), which is why only science worked for a committed player.
**L1** lets every eligible city host its own program: economist 6% → 10%, balanced 8% → 10%,
scholar 38% → 35%. **M2** then slows the last two discoveries (Rocketry 1,400 → 1,600,
Space Flight 2,100 → 2,500), which spreads AI-only wins further:

| Run (400 games) | Egypt | Greece | America | England | Mongolia | Rome | Paths (dom / tech / econ / cult) | Max seat |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| **M2 · H1 + L1 + later science (kept)** | 22.1% | 20.5% | 18.4% | 14.0% | 13.2% | 11.7% | 20 / 26 / 33 / 22% | 22% |

Scholar players still win about 35% against 10% for economist and balanced players. Science
is the one path every civilization can pursue at full strength; economic and cultural wins
lean on civilization bonuses (America's interest, Egypt and Greece's culture), and in those
games a matching computer court usually wins that race first. The adaptive cell, where the
player picks the path their civilization suits, is the fairer measure of player experience.

**Fog follow-ups.** Two AI bugs surfaced once the court planned from its own view. A route
planned earlier in a turn could start where the unit used to stand (long-range aircraft
on a Standard map); orders now re-plan from the unit's current tile. A unit that bumps into
troops hidden in the fog stops for the turn, as a player's would, instead of retrying.

**Human suite on the final rules** (`--suite human`): every cell meets its win-rate band.

| Cell | Games | Win rate |
| --- | ---: | ---: |
| Settler economist / scholar / balanced / rusher | 10 each | 0.8 / 1.0 / 1.0 / 0.8 |
| Prince economist / scholar / balanced | 24 each | 0.08 / 0.33 / 0.13 |
| Prince rusher (4 courts, Frontier) | 20 | 0.15 |
| Prince adaptive | 48 | 0.19 |
| **King adaptive (new)** | 24 | 0.17 |
| Prince exploiter | 24 | 0.04 |

The new King cell caps the same adaptive player at 30% wins: a King rate at Prince's level
would mean the computer courts' head start does nothing. On this run King reads 0.17 against
Prince's 0.19; over 24 and 48 games that gap is within noise, so the cap, not the ordering,
is the gate.

## Phase 3 · fog, telegraphed alarm, and what the proxy can and cannot tell us

**Fog honesty.** A probe re-ran 517 AI turns across 24 games twice: once on the real
state, and once with every unit and city the acting court could not see removed. Hidden
cities never changed a decision. Hidden units changed 13% of turns: mostly a single unit
move (49), but 11 were diplomatic (peace, tribute, coalition talk). Peace and tribute
now count only armies the court has seen (`knownPower`, shared with war planning), so a
tribute demand fails when the victim has not seen the army behind it. Unit movement
still reads the true map: making pathfinding fog-aware made unexplored ocean look
walkable and broke overseas invasions and patrols, for a much smaller effect.

**Telegraphed alarm.** Rivals that start treating a court as a near-winner (three
spaceship modules or a launch, three milestones short of culture, 75% of the economic
goal, a World Bank, or a visible Apollo Program) now produce one `RIVALS_ALARMED` event
naming them and the cause. The player sees an urgent notice, and the military advisor
asks for two defenders in the capital while they are watching. The event repeats only
after the alarm lapses and returns.

**Stage rewards.** Each of the 18 victory stages now grants a one-time gold or science
reward defined in `victoryStages.json`; the notice, the turn record and the pinned goal
show it.

**Results after these changes.** 200 rotated reference games (44×28) resolved 187:
spaceflight 60, cultural 60, economic 44, domination 23. Each path stays under 33% of wins.
By civilization: Egypt 60 (32%), Greece 53, America 33, Mongolia 18, England 13, Rome 10.
All four 50-game gates pass (AI turn 5.7–5.9 ms).

**Open: culture belongs to Egypt.** Egypt took 58 of the 60 cultural wins. Two
single-lever trials, each over 200 games, did not change that and were reverted:

| Trial | Egypt wins | Egypt cultural wins | Balanced player (24) | Adaptive player (48) |
| --- | ---: | ---: | ---: | ---: |
| Current rules | 60 | 58 | 0.08 | 0.21 |
| Great Person step 35 → 25 | 68 | 67 | 0.08 | 0.21 |
| Egypt temple culture 2 → 1 | 54 | 52 | — | — |

Halving temple culture moved Egypt by six wins, inside sampling noise. The cause is not
yet identified; the next step is a per-turn culture breakdown for Egypt against the
other courts on the same seeds, before changing more numbers.

### Does the human proxy predict real players?

**The old Prince floor failed fair games.** The Prince cells required 15% wins over 24
games. A path that is perfectly fair (one win in six) averages four wins and reads three or
fewer 42% of the time, so the cells failed about as often from sampling noise as from real
imbalance. The floors are now set so a fair cell passes 95% of the time: two wins in 24 for
each path-locked cell (a fair path misses 7% of the time), and four in 48 for the adaptive
cell (3%). They catch a path that is close to closed, not a small edge; small edges are
judged on the 200-game runs.


Only partly, and the bench now says so.

- The peaceful proxy is the AI itself, held to one victory path and made peaceful. It is
  an average court, not a player: at turn 100 it ranks at the 0.5–0.67 percentile of
  rival courts in cities, population, gold and discoveries. A six-court Prince game gives
  an average court about one win in six, which is what the cells measure (17–21%). A
  30–50% win rate for real players is reachable only if they play better than the AI,
  which the proxy cannot show.
- Path-locked cells measure how hard each path is for an average court, not what players
  experience. The new adaptive cell lets the proxy pick the peaceful path its position
  favours (with hysteresis), as players do: 21% over 48 games.
- Things a proxy cannot represent: players reload, read the map instead of a fixed
  scoring table, ignore weak advisors, abandon bad starts, and quit games they are
  losing. Each pushes real win rates above the proxy's.

**Calibrating against real games.** Every campaign keeps a ten-turn record of each
nation's cities, population, gold and discoveries, and exported saves carry it. The
calibrate suite reads a folder of exported saves, replays the adaptive proxy on the same
settings, and compares standing at turns 50, 100 and 150:

```sh
corepack pnpm sim-bench --suite calibrate --saves <folder of exported saves>
```

`gap` is the real player's standing minus the proxy's, as a share of rival courts beaten.
Above +0.15, players outpace the proxy and the bench's win rates understate theirs;
below -0.15, the game is harder for them than the bench suggests. A handful of saves from different players gives
a usable reading; one save is an anecdote.

Treat the gold measure with care: players spend their treasury on purchases, while courts
save toward goals, so a low gold standing is not weakness. The two verification saves in
`docs/verification` (Rome, Prince, turn 50) read +0.11 cities, +0.18 population, +0.21
discoveries and −0.44 gold against the proxy. That points the expected way, with the player
ahead of an average court, but two saves are an anecdote.

## Strategic council release · v1.90.0

The council and strategic-supply update was checked on 310 seeded campaigns. Each suite kept its existing thresholds. AI-only campaigns used seeds 2026–2075. Times were measured on GitHub’s Ubuntu runners.

| Prince Continents | Resolved by T200 | Median winning turn | Economic | Cultural | Spaceflight | Domination | Average AI turn |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Playable Standard, 36×36 | 47/50 | 160 | 21 | 18 | 1 | 7 | 4.21 ms |
| Reference, 44×28 | 42/50 | 163 | 14 | 21 | 4 | 3 | 4.37 ms |
| Rotated reference, 44×28 | 45/50 | 165 | 18 | 18 | 8 | 1 | 3.52 ms |

With rotating starts, 18 of 20 Pangaea games, 18 of 20 Archipelago games and 19 of 20 Frontier games finished. All nine automated player profiles passed, with zero rejected orders across the five suites. The results below count wins by the simulated player.

| Difficulty | Economic | Science | Balanced cultural | Conquest | Exploiter |
| --- | ---: | ---: | ---: | ---: | ---: |
| Settler | 10/10 | 7/10 | 10/10 | 7/10 | — |
| Prince | 1/10 | 1/10 | 1/10 | 3/20 | 1/10 |

On Standard seed 2028, Roman forces reached Athens on the turn the Greek ship was due. The Roman attack killed a defender. The remaining garrison held and the ship arrived on turn 160. Spaceflight accounted for one of the 47 resolved Standard campaigns, so this result establishes a viable route on the default map while leaving room to improve its frequency.

The simulated player and rival courts now consider lower-cost defenders when their preferred unit would exceed their spending limit. On the previous build, using the corrected simulated buyer against the original rivals retained one science and one cultural win in ten Prince campaigns each. The turn-80 Roman save in the README gives new players a frontier decision to try. Observed human playtests are still needed to measure whether first-time players recognize and act on the advice.

## Playable Standard and reference outcomes

```sh
corepack pnpm sim-bench --size Standard
corepack pnpm sim-bench
```

Both gates run 50 games for up to 200 turns with six civilizations on Prince. The Standard preset uses the same 36×36 dimensions as New Campaign. The default command retains the historical 44×28 Continents reference. No proxy issues
commands. With no proxy the player slot gets the same AI start as every rival
(start policy `ai`, see `bench/startPolicy.ts`; runs report `startPolicy`), so
the standard gate is a pure AI mirror. A proxy run gives that slot the normal
player start. The benchmark fails if any target below is missed.
Review findings and the follow-up plan are in
[simulation-gaps-review.md](simulation-gaps-review.md).

| Measure | Target |
| --- | --- |
| Games resolved | at least 80% |
| Distinct victory paths | at least 3 in the standard suite |
| Share for any one path | at most 50% |
| Share for a represented path | at least 2% |
| Median victory turn | 150–195 |
| Average AI turn | at most 10 ms |
| Rejected AI commands / invariant violations | 0 |

The victory and behaviour thresholds live in
`packages/sim-core/src/simulation/outcomeTargets.ts`. The campaign strategy
update in v1.89.0 produced these results on seeds 2026–2075 in GitHub Actions.

| Six-civilization Prince Continents | Resolved by T200 | Median winning turn | Economic | Cultural | Spaceflight | Domination | Average AI turn |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Playable Standard, 36×36 | 46/50 | 165 | 23 | 19 | 0 | 4 | 4.79 ms |
| Reference, 44×28 | 41/50 | 166 | 17 | 18 | 3 | 3 | 4.78 ms |
| Rotated reference, 44×28 | 44/50 | 171 | 18 | 15 | 8 | 3 | 6.16 ms |

Each run had zero rejected orders and zero invariant violations. The playable
sample produced no spaceflight wins and economic wins accounted for exactly
half its resolved games. Both reference runs produced all four paths.

In the v1.88.2 playable comparison, America's 2%, 1.5% and 1.75% treasury rates yielded 20, 10 and 13
American economic wins respectively. The 1.5% trial resolved 39 of 50 rotated
reference campaigns, below the 40-game floor. At 1.75% all three sets passed
their outcome and behaviour gates. That release used a 12,500-gold victory target.

`--rotate` shifts the full roster one starting position per game. Over six
games every civilization plays each position once. The designated player seat
advances after each six-game cycle. In AI-only runs all six slots receive the
AI opening, including difficulty-adjusted starting gold. A proxy keeps the
player opening in its designated seat.

```sh
corepack pnpm sim-bench --games 50 --rotate
```

The rotated suite records wins by civilization and seat. America won 17 games,
Egypt 12, Greece eight, England three, and Rome and Mongolia two each.

The conquest planner scores original capitals, stages multi-unit operations and
builds siege weapons. `packages/sim-core/test/domination.test.ts` exercises an
entire six-civilization conquest on the playable Standard map with seed 2040, and
`packages/sim-core/test/operations.test.ts` covers overseas invasion planning.
The four-civ human-rusher cell is the player-facing half of the same check.

## AI behaviour targets

The outcome gates say whether games finish and how the paths are spread. They
do not say whether the AI is any good. These targets measure the AI itself and
are enforced by `evaluateBehaviorTargets` in 50-game AI-only runs. The two columns below use the 44×28 reference map.

| Measure | Target | Standard | Rotated |
| --- | --- | --- | --- |
| Share of resolved games won by one civilization (rotated runs only) | at most 40% | — | 39% (America) |
| Civilizations with at least one win | at least 4 | 5 | 6 |
| Civilizations winning by two or more paths (adaptive, not scripted) | at least 2 | 3 | 3 |
| Civilizations eliminated per game (contested, not an extinction event) | at most 2 | 1.30 | 1.36 |
| AI war declarations per game (rivals use force, not only building) | at least 2 | 11.16 | 12.48 |

The human suite adds targets for how rivals treat a real player
(`HUMAN_RELATION_TARGETS`, checked on the peaceful Prince cells): a peaceful
player is attacked between 0.5 and 6 times a game, wars on the player end
(at least one peace treaty per two declarations), and leaning on known abuses
(the `exploiter` proxy: war/peace cycling, ignoring upkeep, festival spam) beats
honest balanced play by at most 0.3 win rate. Each cell reports `humanRelations`:
wars on and by the player, tribute demands and payments, turns of refused peace,
treaties signed and bought, wars from defensive pacts, and cities lost and taken.

The scholar researches Rocketry in time to build Apollo while researching
Computers and can spend its treasury on peace. The conquest proxy researches
siege weapons and stages a field force at a friendly city near its scouted
objective. It leaves a city defender behind and includes a unit that can occupy
the capital. It seeks peace after taking a rival's last objective. Peaceful
proxies use enemy troops visible within four tiles as a warning for production
and garrison planning. An emergency purchase compares immediate attack reach
with the combat strength and health of the city's defenders.

## Map suite

```sh
corepack pnpm sim-bench-maps
```

Twenty games on each of Pangaea, Archipelago and Frontier, all at 44x28, six
civilizations, Prince, 200 turns, with full seat rotation. Rows include per-civ
and per-seat winner counts. `MAP_OUTCOME_TARGETS` is deliberately looser
than the standard gate: at least 70% resolve, at least two paths appear, no path
holds more than 70% of resolved wins (Archipelago gets 80% because its economy
is trade-driven), the median win lands between turns 140 and 200, and the
average AI turn stays under 10 ms. Path dominance is measured against resolved
games, so unresolved games cannot hide a one-path map. The 20-game probes are a
floor for map health, not a substitute for the 50-game standard gate.

The campaign strategy probe resolved 17/20 Pangaea games, 18/20 Archipelago
games and 18/20 Frontier games. Pangaea and Frontier produced all four
victories. Economic victory led on Archipelago with 12 of its 18 wins, and
domination led on Frontier with nine of 18. The average AI turn took
5.33–6.15 ms across the three maps.

## Human-seat gate

```sh
corepack pnpm sim-bench --suite human --games 10
```

This suite always gives one seat to a human proxy and measures the human result
separately: 36x36 maps, 200 turns, Settler and Prince, four- and six-civ games,
and economist / scholar / balanced / rusher / exploiter archetypes, ten games per
cell (twenty for the Prince conquest cell, whose 10% floor a ten-game sample
cannot resolve). Each
cell has its own win-rate band, earliest-win floor, era floor and AI-turn budget;
the command exits nonzero when a cell fails. On Prince the floor is one win in ten,
not a fraction of a six-game sample. The proxy owns its own tech, production,
government, and diplomatic choices (delegating only unit tactical micro via
`tacticalOnly: true`) and explicitly answers incoming bilateral AI proposals via
`RESPOND_DIPLOMACY_OFFER`. Each cell now reports `paths` from the human seat's
wins only; `allPaths` keeps the whole-table distribution for context. A proxy
order that the rules reject is counted and fails the cell, so a silently dropped
command cannot make a cell look healthier than it is. Every human win in a cell
must be on the archetype's intended path (economist economic, scholar tech,
balanced cultural, rusher domination), so an off-path win fails the cell. The
reported turn time now covers AI seats only, not the human proxy.

Do not apply the standard win-rate target to the human suite. The human seat changes
the map, turn order, diplomacy and the number of AI competitors.

All nine campaign strategy profiles passed, with zero rejected orders across
100 games. The Prince research, cultural and economic profiles each reached
their one-win floor. AI turns in these games averaged 2.30–4.36 ms per profile.

| Human profile | Four-civ Settler wins | Earliest Settler win | Prince wins | Earliest Prince win |
| --- | ---: | ---: | ---: | ---: |
| Economist, Continents | 10/10 | T125 | 1/10 | T154 |
| Scholar, Continents | 6/10 | T136 | 1/10 | T165 |
| Balanced, Continents | 10/10 | T131 | 1/10 | T171 |
| Rusher, Frontier | 6/10 | T92 | 3/20 | T104 |
| Exploiter, Continents | — | — | 1/10 | T164 |

The Prince Continents profiles use six civilizations. The Prince Frontier
profile uses four. The exploiter won by culture, matching the balanced
profile’s win rate.

## Why 200 turns

The last steps of the slow paths are intentionally back-loaded: four modules plus a
five-turn flight, 11,000 gold plus five funded World Bank turns, 15 cultural milestones plus
the United Nations. A 150-turn cutoff measures mostly pre-victory positions. An earlier reference batch produced 3/50 wins by turn 150 and 45/50 by turn 200.

Domination now requires all **original capitals**, not every ordinary town. This keeps
the objective legible and achievable without turning a six-civ game into a city-sweep.

### Domination trials (win condition unchanged)

All runs are 50 games on the reference map (ref), rotated seats (rot) and Standard size (std). "Capital captures" counts original capitals taken across 12 rotated probe games.

| Trial | Change | Capital captures | Domination wins ref / rot / std | Gates |
|---|---|---|---|---|
| Phase 2 | (baseline) | 27 | 4 / 1 / 5 | Standard fails economic 51% |
| A | siege units +100% vs cities (was +50%) | 31 | 5 / 1 / 5 | all pass; **kept** |
| B | domination war plan +4 desire | – | no gain | reverted |
| C | conquerors keep up to 4 siege units | 18 | 3 / 1 / 3 | ref and rot fail; reverted |
| D | capturing a capital plunders 50% of the treasury | 27 | 4 / 0 / 6 | rot fails a behaviour gate; reverted |
| E | a conqueror holding half the capitals wants war with any capital holder | 27 | 3 / 1 / 5 | pass, no gain; reverted |
| F | conquerors may open wars from turn 45 (was 70) | 29 | 4 / 3 / 5 | ref resolves 76% (< 80%); reverted |
| K | a court holding half the capitals refuses gold for peace with a capital holder (`peace.conquerorHoldoutShare` 50) | – | – | pass; **kept** |
| L | an invasion (or a conqueror at war) builds one transport per six soldiers, up to 4; a missing transport is as urgent as a missing fleet | – | – | pass; **kept** |
| M + N | the AI no longer retires a transport for a successor with no cargo (caravel to cruiser) | – | – | pass; **kept** |
| K–N together | 200-game endgame probe: domination wins 16 → 27 of 200 | – | 9 / 5 / 7 | all pass; **kept** |
| O | (loading tweak) | – | no gain | reverted |
| P | during an overseas invasion, troops board, ships sail and troops land by the invasion target, not the nearest enemy city (which kept armies home whenever a lesser enemy town was reachable on foot) | 200-game probe: loaded transports +15%, domination 27 → 30 of 200 | 6 / 6 / 8 | all pass; **kept** |
| Q | idle invasion transports wait off the staging port | – | no gain beyond P | reverted |

Findings: captured capitals are almost never retaken (1 retake in 31 captures). Conquest is slow, not fragile. Capitals rarely fall before turn 100–140. Leading conquerors often finish holding 4–5 of 6 capitals, with the last ones overseas or held by a civ they are at peace with, while a builder path finishes first around turn 170.

After K–N, 47 of 51 missing capitals in near-domination games were overseas, and transports exist (about 1.3 per conqueror) but are rarely loaded (about 0.27). Loading is the next bottleneck. A loading probe found 89% of transports empty, most at sea: in 57% of war turns an enemy town was reachable on foot, so troops never boarded (fixed by P).
