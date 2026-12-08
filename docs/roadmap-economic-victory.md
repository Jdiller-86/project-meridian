# Roadmap: economic victory, build then spend

**Goal:** the economic victory rewards *running* the strongest economy, not *hoarding* gold. A player earns Economic Standing from trade, resources and industry. Then they spend gold and goodwill to open World Bank branches in rival capitals. Rivals can see the race and stop it through diplomacy.

**Why:** at Prince (v2.6.1, 96 games, seeds 2026 and 7000), a player locked to the economic path wins 5%. Its treasury peaks at a median of 8,170 gold against the 15,000 goal. It reaches 15,000 in only 7 of 96 games and finishes the World Bank in none. Every other system rewards spending gold, so the hoard goal works against good play. Counterplay is not the cause: only 20 of 220 wars on the player came while a bank was under way. The full findings are in the "Economic and cultural victory: findings and redesign options" doc in this project. The trial log is `sim-gates/prince-balance-trials-2026-12-08.md` in project files.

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
| Industrial city | `standing.industrialCity` each | A city with a Factory, rail-connected to the capital, while `freightPowered` (Railroads and coal) is true. |
| Bank or Market | `standing.bank`, `standing.market` each | Small; keeps the early game on the path. |

- New state: `Civilization.economicStanding: number` and `Civilization.standingRate: number`. The rate is cached for the UI and the AI.
- New function: `economicStandingRate(state, civId)` in a new `systems/standing.ts`. Call it from `resolveEndTurn` in `economy.ts` next to the reparations block.
- An embargo *against* a court removes its foreign routes with the embargoing court (this already happens through `pair.deals = []` and route closure). Standing therefore slows naturally, with no special case.
- Target: `standing.target` (start near the value a focused court reaches around turn 120 at Prince; tune in Phase 4).
- Replaces the 15,000-gold check. `ECONOMIC_TARGET`, `economicWorth`, `investmentCredit` and `recordInvestment` are removed or reduced to whatever other code still needs (see 3.3).

### 1.2 World Bank charter (the turn)

- The World Bank wonder stays in `buildings.json`, but its rule changes. It unlocks when `economicStanding >= standing.target` and Economics is known. It builds as a normal wonder in the capital (`cost` in production; drop the 8 funded turns and the treasury pause).
- Completing it **charters the bank**. It emits `WORLD_BANK_CHARTERED`, starts a global alert, and lets the court open branches.

### 1.3 Branches (the spend phase)

- New command `OPEN_BRANCH { civId, targetCivId }`. It opens a branch in the target court's *current* capital.
- Allowed only when (new `branchBlock(state, civId, targetCivId)` in `diplomacy.ts`, returning a reason like `embargoBlock`):
  - The bank is chartered and the target is met, alive and not barbarian.
  - The two courts are not at war, and neither embargoes the other.
  - No branch is open or opening there already.
  - The court can pay `branch.baseGold + branch.goldPerTargetCity × target's city count`. The target's opinion of the court lowers the price: up to `branch.opinionDiscountPercent` off at high opinion. Allies pay `branch.allyDiscountPercent` less.
- Paying starts an **opening** that takes `branch.openTurns` turns. It is public: an alert shows to every court that has met the target. When it completes, emit `BRANCH_OPENED`.
- New state on the relation pair: `branches?: { [ownerCivId]: { status: 'opening' | 'open'; readyTurn?: number } }`.
- **Closing a branch.**
  - War between owner and host closes it, with no refund.
  - A host's new embargo *suspends* it; it doesn't count until the embargo ends.
  - A host can also expel it with a new command, `CLOSE_BRANCH`. That costs the host opinion with the owner (`remember(... 'expelled_branch' ...)`) and with third parties who hold branches there. It has a cooldown of `branch.expelCooldownTurns`.
- **Victory:** the court has *open, unsuspended* branches in the capitals of at least `livingRivals - branch.slack` living rivals (start with `slack: 0` for 4 civs and `1` for 6 or more; tune). It wins at the end of its turn. Add the check in `victory.ts`, replacing the `progress.economic === 1 && world_bank` clause.

### 1.4 Counterplay, and the answers to it

| Rival move | Effect | The economic player's answer |
|---|---|---|
| Embargo | Cuts foreign routes (slows Standing), suspends that capital's branch, blocks new ones | Make the embargo costly: it already lowers the embargoer's trade. Offer a deal; new deal term `liftEmbargo` in `TRADE_DEAL`. Open branches elsewhere first. |
| War | Closes that branch | Peace (existing), allies (defensive pacts exist) |
| Expel branch | Closes it, and the host pays opinion | Reopen after the cooldown; better relations raise the opinion cost of expelling |
| Coalition | Existing runaway-leader logic. The public clock becomes "a court has a chartered bank and needs 1 or 2 more branches" | Diplomacy, as above |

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

Add to `balance.json`, with matching Zod schemas in `packages/content/src/schemas.ts`:

```json
"standing": { "target": 0, "foreignRoute": 0, "partnerBonus": 0, "domesticRoute": 0, "luxury": 0, "strategic": 0, "industrialCity": 0, "bank": 0, "market": 0 },
"branch": { "baseGold": 0, "goldPerTargetCity": 0, "opinionDiscountPercent": 0, "allyDiscountPercent": 0, "openTurns": 0, "expelCooldownTurns": 0, "slack": { "small": 0, "large": 1 } }
```

Phase 1 sets the starting values from a short calibration run. Leave none at 0.

Remove `economy.victoryGold`, `economy.investmentPercent` and `economy.investmentCapPercent` once nothing reads them. Also remove `embargo.bankDelayTurns` and `embargo.maxBankDelayTurns`.

Edit `world_bank` in `buildings.json`: new `cost` (production), new description, and an `unlock` condition for Standing (schema field `requiresStanding: true` or similar).

Rewrite the `economic` entries of `victoryStages.json`: open a trade route, reach 25% of the Standing target, an industrial city, charter the World Bank, open the first branch.

---

## 3 · Code map

### 3.1 sim-core rules

| File | Change |
|---|---|
| `src/systems/standing.ts` (new) | `economicStandingRate`, `economicClock`, branch requirement helpers |
| `src/systems/economy.ts` | Accrue Standing in `resolveEndTurn`; World Bank becomes a normal wonder; remove `bankTurns` funding and pause logic (lines near 90, 103–117, 425, 456, 490, 711–744) |
| `src/systems/diplomacy.ts` | `branchBlock`, `resolveOpenBranch`, `resolveCloseBranch`; branch closure on `DECLARE_WAR`; suspension under embargo; `liftEmbargo` deal term; update `isRunawayLeader`, `alarmTriggers`, `resolveEmbargo` |
| `src/systems/victory.ts` | `victoryProgress().economic` = Standing share before the charter, branch share after; new win check |
| `src/systems/treasury.ts` | Remove the World Bank reserve from `canFundAiExpense` |
| `src/commands/types.ts`, `applyCommand.ts` | `OPEN_BRANCH`, `CLOSE_BRANCH` commands; `WORLD_BANK_CHARTERED`, `BRANCH_OPENING`, `BRANCH_OPENED`, `BRANCH_CLOSED`, `BRANCH_SUSPENDED` events; GLOBAL_ALERT for branch openings |
| `src/state/types.ts` | `economicStanding`, `standingRate`, `bankChartered`, pair `branches`; remove `bankTurns`, `bankDelayTotal` |
| `src/systems/mapgen.ts` | Save validation for the new fields; load old saves by giving `economicStanding` a value from their treasury and dropping `bankTurns` (add a test with an old save fixture) |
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
- Replace the `hadBank` stopped-victory tracking: a stopped victory is now a branch closed or suspended while the owner needed 2 or fewer more.
- Add the funnel report from `sim-gates/bench-funnel-instrumentation.patch` (project files) as a permanent `--funnel` output. For the economic path it reports Standing at turns 100 and 150, charter turn, branches opened, closed and suspended, and a win/loss reason.

### 3.4 Web UI (`apps/web/src/ui`)

Update `VictoryPanel.ts`, `victoryPaths.ts`, `victoryTracking.ts`, `victoryAdvice.ts`, `rivalRace.ts`, `rivalDeadlines.ts`, `cityPlanning.ts`, `majorEvents.ts`, `DiplomacyScreen.ts`, `mechanicsGuides.ts`, `codexEntries.ts`, `endgameReport.ts`.

- Victory panel: a Standing bar with the per-source rate breakdown; after the charter, a capitals checklist (open, opening, blocked: war or embargo, suspended).
- Diplomacy screen: an "Open branch" action with price and `branchBlock` reason; "Expel branch" on the host side; a `liftEmbargo` term in the deal table.
- Map: a branch marker on capitals that host one, coloured by owner.
- Countdown banners and rival race: branch openings and "needs N more branches".
- Playwright tests for the panel, the diplomacy actions and the banner.

### 3.5 Art

New assets: a World Bank branch map marker (one design, tinted by civ colour), and icons for Standing, branch open, blocked and suspended. Optionally, a new World Bank wonder portrait if the old one implies the funded-turn mechanic.

Every image must follow `DESIGN.md` and `docs/audit/art-acceptance-protocol.md`, and pass `python3 apps/web/scripts/check_art.py --path <changed-path> --proof /tmp/proof.png --strict` with zero violations before commit (AGENTS.md rule 8). Generated images get no exemption. Complete `docs/audit/asset-styling-checklist.md`.

---

## 4 · Tests (Vitest, before UI)

New `packages/sim-core/test/economicVictory.test.ts`:
- The Standing rate counts each source once. Foreign routes beat domestic ones, distinct partners add a bonus, and an industrial city needs Factory, rail and coal.
- Standing accrues at end of turn and never falls when gold is spent.
- The World Bank is unbuildable below the target and charters on completion.
- `branchBlock`: war, embargo either way, unmet, dead target, already open, can't afford.
- An opening completes after `openTurns`. War during an opening cancels it; an embargo suspends an open branch, and lifting it restores the branch.
- `CLOSE_BRANCH` closes the branch, records the memory and enforces the cooldown.
- The win fires with `livingRivals - slack` branches and not one fewer. An eliminated rival is not required.
- `liftEmbargo` deal term ends the embargo.
- Old save migration loads and validates.
- AI: a court on the economic plan opens a branch when one is available, and a rival with a branch-race leader in sight embargoes or expels it.

Update the tests that assume the old rules: `coalitions.test.ts`, `statecraft.test.ts`, `campaign.test.ts`, the economy and victory tests, and the web victory tests. Search for `world_bank`, `ECONOMIC_TARGET`, `economicWorth` and `bankTurns`.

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
