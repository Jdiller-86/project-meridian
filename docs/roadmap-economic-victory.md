# Roadmap: economic victory, build then spend

**Goal:** the economic victory rewards *running* the strongest economy, not *hoarding* gold. A player earns Economic Standing from trade, resources and industry. Then they spend gold and goodwill to open World Bank branches in rival capitals. Rivals can see the race and stop it through diplomacy.

**Why:** at Prince (v2.6.1, 96 games, seeds 2026 and 7000), a player locked to the economic path wins 5%. Its treasury peaks at a median of 8,170 gold against the 15,000 goal. It reaches 15,000 in only 7 of 96 games and finishes the World Bank in none. Every other system rewards spending gold, so the hoard goal works against good play. Counterplay is not the cause: only 20 of 220 wars on the player came while a bank was under way.

**Inspiration:** Civilization VII builds economic progress from resources, treasure fleets and industrial cities. A banker then opens a World Bank office in every capital ([PC Gamer guide](https://pcgamer.com/games/strategy/civilization-7-victory-legacy-paths-win-conditions-guide), [dev diary](https://civilization.2k.com/civ-vii/game-guide/dev-diary/victories-post-launch/)). Meridian borrows the *shape* (build, then spend across the map). It does not borrow names, art, era structure or numbers. Use Meridian's own terms below.

Rules from `AGENTS.md` still apply:
- `sim-core` stays pure and deterministic.
- Numbers live in `packages/content/data`.
- Every mechanic gets Vitest tests before any UI.
- All state changes go through `applyCommand`.
- All art passes the art gate.

---

## 1 · The new rules

### 1.1 Economic Standing (the build phase)

Each court accumulates **Economic Standing** points at the end of its turn. They are never spent and never lost, so spending gold never sets a builder back.

| Source | Points per turn | Notes |
|---|---|---|
| Foreign trade route | `standing.foreignRoute` each | A route to another court's city. Routes to *different* partner courts add `standing.partnerBonus` once per partner. |
| Domestic trade route | `standing.domesticRoute` each | Lower than foreign. |
| Distinct luxury resource available | `standing.luxury` each | Use `availableResource` (owned or traded), so trade deals count. |
| Distinct strategic resource available | `standing.strategic` each | Same rule. |
| Industrial city | `standing.industrialCity` each | A city with a Factory while `freightPowered` (Railroads and coal) is true: the capital always counts, and other cities count when connected to the capital by a continuous `railLink` path. |
| Bank or Market | `standing.bank`, `standing.market` each | Small; keeps the early game on the path. |

- New state: `Civilization.economicStanding: number` and `Civilization.standingRate: number`. The rate is cached for the UI and the AI.
- New function: `economicStandingRate(state, civId)` in a new `systems/standing.ts`. Call it from `resolveEndTurn` in `economy.ts` next to the reparations block.
- An embargo *against* a court removes its foreign routes with the embargoing court (this already happens through `pair.deals = []` and route closure). Standing therefore slows naturally, with no special case.
- Target: `standing.target` (start near the value a focused court reaches around turn 120 at Prince; tune in Phase 4).
- Replaces the 15,000-gold check. Remove `ECONOMIC_TARGET`, `economicWorth`, `investmentCredit`, `recordInvestment`, and `Civilization.investedGold` across `treasury.ts`, `victory.ts`, `applyCommand.ts`, `caravans.ts`, `src/index.ts`, and `state/types.ts`.

### 1.2 World Bank charter (the turn)

- The World Bank wonder stays in `buildings.json`, but its rule changes. It unlocks when `economicStanding >= standing.target` and Economics is known. It builds as a normal wonder in the capital (`cost` in production; drop the 8 funded turns and the treasury pause).
- **Per-civilization charter:** Change `world_bank` in `economy.ts` (`getAvailableBuilds`) from world-unique to per-civilization (`scope = owned`, like `apollo_program`) so multiple economic rivals can charter banks and race for branches in the same capitals.
- Completing it **charters the bank**. It emits `WORLD_BANK_CHARTERED`, starts a global alert, and lets the court open branches.
- Derive chartered status from holding the `world_bank` wonder in your own capital (`hasWorldBank(state, civId)` = `owned.some(c => c.isCapital && c.wonders?.includes('world_bank'))`). Capturing a rival's World Bank capital suspends their charter until they recapture it (and does not hand a free charter to the invader, since the captured city is not the invader's capital).

### 1.3 Branches (the spend phase)

- New command `OPEN_BRANCH { civId, targetCivId }`. It opens a branch in the target court's *current* capital. A court may open branches in multiple rival capitals in parallel if it can afford them.
- Allowed only when (new `branchBlock(state, civId, targetCivId)` in `diplomacy.ts`, returning a reason like `embargoBlock`):
  - The court holds its World Bank (`hasWorldBank`) and the target is met, alive and not barbarian.
  - The two courts are not at war (embargoes and hostility raise the price instead of hard-blocking).
  - No branch is open or opening there already, and the host's expel cooldown (`branchExpelledUntil`) has expired.
  - The court can pay `branchPrice(state, civId, targetCivId)`: base `branch.baseGold + branch.goldPerTargetCity × target's city count`. Positive target opinion (`0..8`, clamped) linearly discounts up to `branch.opinionDiscountPercent`, and allies get an additional `branch.allyDiscountPercent` off (floored at 25% of base price, `>= 1` gold). Hostile opinion (`< 0`) and an active embargo each add a gold surcharge (`branch.hostileSurchargePercent`, `branch.embargoSurchargePercent`).
- Paying starts an **opening** that takes `branch.openTurns` turns (`readyTurn = state.turn + branch.openTurns`). It is public: an alert shows to every court that has met the target. At the end of the owner's turn when `state.turn >= readyTurn` (right before `checkVictory`), it transitions to `'open'` and emits `BRANCH_OPENED`.
- New state on `Relation`:
  - `branches?: Record<CivId, { status: 'opening' | 'open'; readyTurn?: number; delayTotal?: number }>`
  - `branchExpelledUntil?: Record<CivId, number>` (keyed by owner civId; blocks reopening until that turn)
  - Add `'expelled_branch'` to `DiplomaticMemory['kind']`.
- **Bounded counterplay (matching Tech & Cultural):**
  - **Once a branch finishes opening (`status: 'open'`), it is permanent** — remote wars or embargoes cannot erase an established branch. Hard counterplay is conquering the owner's World Bank capital (which suspends their charter until recaptured) or winning another victory first.
  - **War** cancels an *in-progress* `'opening'` branch with no refund and emits `BRANCH_CLOSED` (and blocks starting new openings while at war).
  - **Embargo** slows Standing (by severing foreign trade routes), raises the price of new openings (`embargoSurchargePercent`), and adds a **capped delay** (`branch.embargoDelayTurns`, up to `branch.maxDelayTurns`) to an in-progress `'opening'` branch (emitting `BRANCH_DELAYED`).
  - **Expel (`CLOSE_BRANCH`)** lets a host cancel an *in-progress* `'opening'` branch (not an already-established one), costing opinion (`remember(..., 'expelled_branch', ...)`) with the owner and with third-party civs that hold branches there, and setting `branchExpelledUntil[ownerCivId] = state.turn + branch.expelCooldownTurns`.
  - If a host's capital moves (`ensureCapital`), the branch remains on the `Relation` pair and follows the host's current capital automatically. If a host is eliminated (`removeDefeatedForces`), clean up its `pair.branches` entries.
- **Victory:** the court holds its World Bank and has `'open'` branches in the capitals of at least `Math.max(1, livingRivals - branch.slack)` living rivals (start with `slack: 0` for ≤5 civs and `1` for 6 or more; tune). It wins at the end of its turn. Add the check in `victory.ts`, replacing the `progress.economic === 1 && world_bank` clause.

### 1.4 Counterplay, and the answers to it

| Rival move | Effect | The economic player's answer |
|---|---|---|
| Embargo | Cuts foreign routes (slows Standing), raises branch opening price, and adds a capped delay to an in-progress opening | Offer a deal with the new `liftEmbargo` term in `TRADE_DEAL`, or pay the surcharge to push through |
| War | Cancels an in-progress opening (never erases an established branch) and blocks new openings while at war | Make peace (existing), keep alliances/defensive pacts, or open branches in other capitals first |
| Expel branch | Cancels an in-progress opening at an opinion cost with the owner and third-party branch holders | Reopen after cooldown; higher relations make expelling more costly |
| Capture World Bank capital | Suspends the charter until recaptured (same hard counterplay as capturing a Tech/UN capital) | Defend the capital or recapture it |
| Coalition | Existing runaway-leader logic. The public clock becomes "a court has a chartered bank and needs 1 or 2 more branches" | Diplomacy, alliances, and parallel branch openings |

Update the public-clock checks that look for `productionQueue[0]?.id === 'world_bank'`:
- `isRunawayLeader` and `alarmTriggers` in `diplomacy.ts`
- `warDesire` in `warPlanning.ts`
- the embargo and coalition code in `utilityAI.ts`
- `operations.ts`
- `rivalBankRace` in `victoryPlan.ts`

Use one helper, `economicClock(state, civId): { branchesOpen, branchesNeeded, nextReadyTurn } | undefined`.

Remove the embargo bank-delay code: `bankDelayTurns`, `maxBankDelayTurns`, `bankDelayed` and `bankDelayTotal`.

---

## 2 · Data (`packages/content`)

Add to `balance.json`, with matching Zod schemas in `packages/content/src/index.ts` (where `BALANCE` and `VICTORY_STAGES` are validated):

```json
"standing": { "target": 0, "foreignRoute": 0, "partnerBonus": 0, "domesticRoute": 0, "luxury": 0, "strategic": 0, "industrialCity": 0, "bank": 0, "market": 0 },
"branch": { "baseGold": 0, "goldPerTargetCity": 0, "opinionDiscountPercent": 0, "allyDiscountPercent": 0, "hostileSurchargePercent": 0, "embargoSurchargePercent": 0, "openTurns": 0, "embargoDelayTurns": 0, "maxDelayTurns": 0, "expelCooldownTurns": 0, "slack": { "small": 0, "large": 1 } }
```

Phase 1 sets the starting values from a short calibration run. Leave none at 0.

Remove `economy.victoryGold`, `economy.investmentPercent` and `economy.investmentCapPercent` once nothing reads them. Also remove `embargo.bankDelayTurns` and `embargo.maxBankDelayTurns`.

Edit `world_bank` in `buildings.json`: new `cost` (production), new description, and an `unlock` condition for Standing (`requiresStanding: true` in `BuildingDefSchema` in `packages/content/src/schemas.ts`).

Rewrite the `economic` entries of `victoryStages.json`: open a trade route, reach 25% of the Standing target, an industrial city, charter the World Bank, open the first branch. Add the matching stage metrics (`tradeRoute`, `standingPercent`, `industrialCity`, `worldBank`, `branch`) to `VICTORY_STAGES` in `packages/content/src/index.ts` and `victoryStageReport` in `packages/sim-core/src/systems/victory.ts`.

---

## 3 · Code map

### 3.1 sim-core rules

| File | Change |
|---|---|
| `src/systems/standing.ts` (new) | `economicStandingRate`, `standingBreakdown`, `hasWorldBank`, `branchPrice`, `isBranchActive`, `economicClock`, branch requirement helpers |
| `src/systems/economy.ts` | Accrue Standing and mature opening branches in `resolveEndTurn`; World Bank becomes a normal per-civ wonder (`scope = owned`); remove `bankTurns` funding and pause logic (lines near 90, 103–117, 425, 433, 456, 490, 711–744) |
| `src/systems/diplomacy.ts` | `branchBlock`, `resolveOpenBranch`, `resolveCloseBranch`; cancel opening branch on `DECLARE_WAR`; capped delay on opening branch under embargo; `liftEmbargo` on `DealSide` (validate in `validateDealTerms`, price in `assessDeal`, execute in `TRADE_DEAL`); update `isRunawayLeader`, `alarmTriggers`, `resolveEmbargo` |
| `src/systems/victory.ts` | Monotonic `victoryProgress().economic`: `0.0–0.6` for Standing, `+0.1` for holding World Bank, `0.7–1.0` for active branch share (no drop on charter); new win check; clean up `pair.branches` in `removeDefeatedForces`; new `victoryStageReport` metrics |
| `src/systems/treasury.ts`, `caravans.ts`, `src/index.ts` | Remove the World Bank reserve from `canFundAiExpense` and delete `ECONOMIC_TARGET`, `economicWorth`, `investmentCredit`, `recordInvestment` |
| `src/commands/types.ts`, `applyCommand.ts` | `OPEN_BRANCH`, `CLOSE_BRANCH` commands; `liftEmbargo?: boolean` on `DealSide`; `WORLD_BANK_CHARTERED`, `BRANCH_OPENING`, `BRANCH_OPENED`, `BRANCH_CLOSED`, `BRANCH_DELAYED` events; `GLOBAL_ALERT` for branch openings |
| `src/state/types.ts` | `economicStanding`, `standingRate`, `Relation.branches`, `Relation.branchExpelledUntil`, `'expelled_branch'` memory kind; remove `bankTurns`, `bankDelayTotal`, `investedGold` |
| `src/systems/mapgen.ts` | `restoreGameState` validation for the new fields; load old saves by seeding `economicStanding` from treasury/investedGold and dropping `bankTurns`/`bankDelayTotal` (add a test with an old save fixture) |
| `src/systems/advisors.ts` | Economic advice: next Standing source, and which capitals are open for branches |

### 3.2 AI (`src/ai`)

- `victoryPlan.ts`: replace the gold projection for the economic path with *(target − Standing) / rate + charter build + branch openings*, where branch time counts the capitals currently blocked by war or embargo. Keep calibration (actual ÷ projected) in the 0.7–1.4 band the bench already reports.
- `utilityAI.ts`, economic plan:
  - Build caravans to *foreign* partners first, and Factories plus rail in coal-powered cities.
  - Trade for missing luxuries and strategics.
  - After the charter, open branches cheapest-first, make peace with blocked hosts, and offer `liftEmbargo` deals.
- `utilityAI.ts`, counterplay: once a rival needs 2 or fewer branches, embargo it or expel its branch. Weigh this by how close you are to your own win, so not every court piles on. Keep the coalition request flow, and add a `join_embargo` case for branch races.
- `operations.ts` and `warPlanning.ts`: switch to `economicClock`.

### 3.3 Bench (`packages/sim-core/bench.ts`)

- Economist proxy: it already delegates to `runAiTurn` with `plan: 'economic'`. Update its diplomacy so it answers `liftEmbargo` and keeps peace with branch hosts. Update the tech beeline list.
- Replace the `hadBank` stopped-victory tracking: a stopped victory is now an opening branch closed/delayed or World Bank capital lost while the owner needed 2 or fewer more branches.
- Add a permanent `--funnel` report flag to `bench.ts`: for the economic path, output per-source Standing rate averages, Standing at turns 100 and 150, charter turn & charter rate, branches opened/closed/delayed, and win/loss reason breakdown.

### 3.4 Web UI & Renderer (`apps/web/src`)

Update `VictoryPanel.ts`, `victoryPaths.ts`, `victoryTracking.ts`, `victoryAdvice.ts`, `rivalRace.ts`, `rivalDeadlines.ts`, `cityPlanning.ts`, `CityScreen.ts`, `MapOrders.ts`, `majorEvents.ts`, `DiplomacyScreen.ts`, `dealTable.ts`, `mechanicsGuides.ts`, `codexEntries.ts`, `endgameReport.ts`, `apps/web/src/renderer/IsoMapView.ts`, plus visual fixtures (`apps/web/visual/scenes.js`, `apps/web/visual/victory.pw.mjs`).

- Victory panel: a Standing bar with the per-source rate breakdown; after the charter, a capitals checklist (open, opening, delayed, blocked: war or cooldown, embargo surcharge).
- City screen & map orders: remove the special-case `world_bank` funded-turns display and reset warning so it displays like a normal wonder.
- Diplomacy screen & deal table: an "Open branch" action with price and `branchBlock` reason; "Expel branch" on the host side; a `liftEmbargo` term in the deal table.
- Map (`IsoMapView.ts`): a branch marker on capitals that host one, tinted by owner civ colour.
- Countdown banners and rival race: branch openings and "needs N more branches".
- Playwright tests for the panel, the diplomacy actions and the banner.

### 3.5 Art

New custom assets (all matching `DESIGN.md` pen-and-wash storybook style and Tier 3 Parchment UI conventions):
- `apps/web/public/assets/ui/chrome/branch-marker.png` — World Bank branch map marker (neutral white/parchment inlay medallion tinted at runtime by owner civ colour in `IsoMapView.ts`, matching `city-seal.png` / `unit-marker.png`).
- `apps/web/public/assets/ui/folio/standing.webp` — Economic Standing emblem (mercantile scales/ledger seal for the Victory Panel Standing bar).
- `apps/web/public/assets/ui/folio/branch-open.webp`, `branch-opening.webp`, `branch-delayed.webp`, `branch-blocked.webp` — Branch status icons for the capitals checklist and Diplomacy Screen (readable at 32–48 px).
- `apps/web/public/assets/city-ledger/projects/world_bank.webp` — Inspect existing portrait; keep if it fits the chartered-bank theme, or regenerate only if it visually implies the old hoard/turn-counter mechanic.

Every image must follow `DESIGN.md` and `docs/audit/art-acceptance-protocol.md`, and pass `python3 apps/web/scripts/check_art.py --path <changed-path> --proof /tmp/proof.png --strict` with zero violations before commit (AGENTS.md rule 8). Generated images get no exemption. Complete `docs/audit/asset-styling-checklist.md` and log prompts in `docs/audit/artwork-prompts.txt`.

---

## 4 · Tests (Vitest, before UI)

New `packages/sim-core/test/economicVictory.test.ts`:
- The Standing rate counts each source once. Foreign routes beat domestic ones, distinct partners add a bonus, and an industrial city needs Factory, rail and coal.
- Standing accrues at end of turn and never falls when gold is spent.
- The World Bank is unbuildable below the target and charters on completion.
- `branchBlock`: war, unmet, dead target, already open/opening, expel cooldown, can't afford; embargo/hostility raise price instead of hard-blocking.
- An opening completes after `openTurns`. War during an opening cancels it; an embargo adds a capped delay (`maxDelayTurns`). Once `'open'`, war or embargo does not close it; capturing the owner's World Bank capital suspends the charter until recaptured.
- `CLOSE_BRANCH` cancels an opening branch (not an established one), records the memory and enforces the cooldown.
- The win fires with `livingRivals - slack` branches and not one fewer. An eliminated rival is not required.
- `liftEmbargo` deal term ends the embargo.
- Old save migration loads and validates.
- AI: a court on the economic plan opens a branch when one is available, and a rival with a branch-race leader in sight embargoes or expels it.

Update the tests that assume the old rules: `coalitions.test.ts`, `statecraft.test.ts`, `campaign.test.ts`, `counterplay.test.ts`, `economy.test.ts`, `city-management.test.ts`, `espionage.test.ts`, `phase3.test.ts`, `alarm-intel.test.ts`, `caravans.test.ts`, `negotiation.test.ts`, `path-parity.test.ts`, `victory-stages.test.ts`, and the web victory tests (`apps/web/test/`). Search for `world_bank`, `ECONOMIC_TARGET`, `economicWorth` and `bankTurns`.

---

## 5 · Order of work and exit criteria

| Phase | Content | Exit criteria |
|---|---|---|
| 1 | Standing (1.1) + data + tests; no victory change yet; bench `--funnel` | Tests pass; funnel shows Standing rates per source; pick `standing.target` so a focused AI court reaches it at a median of about turn 115–125 at Prince |
| 2 | Charter + branches + victory check (1.2, 1.3) + tests; remove the 15k goal and bank-turn code | Tests pass; `pnpm typecheck`, `pnpm test` green; old saves load |
| 3 | AI planning and counterplay (3.2) + bench proxy (3.3) | AI calibration 0.7–1.4 for the economic path; zero rejected orders in all bench suites |
| 4 | Tuning | See targets below, on 144 games per cell (seeds 2026, 7000, 9000) |
| 5 | UI + Playwright (3.4) | Visual tests pass; one manual playthrough to an economic win |
| 6 | Art (3.5) | Every asset passes `check_art.py --strict` |
| 7 | Docs + release | `docs/simulation-outcomes.md` section with before/after tables; release per AGENTS.md rule 7 |

**Phase 4 targets** (judge the game, never move a gate floor to pass):

| Measure | Now (v2.6.1) | Target |
|---|---|---|
| Locked economist player, Prince 6-civ | 4–6% | 10–15% |
| Economist funnel: charter reached | 0 of 96 banks finished | at least 30% of games |
| Adaptive player, Prince | 8% | not lower |
| King adaptive | 8% | ≤ 30% (gate cap) |
| AI-only rotated 200 games: economic share | 23.6% | 15–35%, and every path in 15–35% |
| Stopped victories, lead changes, photo finish, coalition wars | v2.6.0 table | still meet the push-and-pull targets |
| Median economic win turn | ~153 | 140–165, not earlier than the other paths' medians by more than 10 turns |
| Rejected orders / AI turn ms | 0 / ~6 ms | 0 / < 10 ms |

Run commands:
- One cell (~3 min): `pnpm sim-bench --games 48 --size 36 --civs 6 --player each --proxy economist --seed <s>`
- AI-only: `pnpm sim-bench --games 200 --rotate --seed 5000`
- Human suite: `pnpm sim-bench-human`

48-game cells vary by ±2 wins, so confirm every change on three seed ranges.

---

## 6 · Out of scope

- The cultural path. It has its own problem: the cultural player is conquered in about 30% of games. That needs separate work (options C1–C3 in the findings doc).
- The Settler rusher early-win cell (turn 88 vs the turn-90 limit).
