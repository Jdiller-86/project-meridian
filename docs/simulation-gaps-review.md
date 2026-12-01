# Simulation gaps: review and implementation handoff

**Branch:** `feature/simulation-gaps`
**Base:** `main` at `137dcf3`
**Date:** 2026-12-01
**Status:** Harness, gates, coverage and documentation fixes are implemented and verified on the branch. The open items below are structural/CI work and one design decision, not failing gates.

This document is written to be handed to another engineer or model for review and follow-up implementation. It separates what is already done from what is still worth changing, so the existing work is not rebuilt by mistake.

## Findings at a glance

- The old harness silently ignored rejected human commands, accepted stale trades, and let one on-path win satisfy the human path gate.
- Rotation sent rivals through the hotseat player path, giving them human starts; the corrected `aiRivals`/`playerSeat` path permutes all six seats with normal AI rivals.
- Map dominance counted unresolved games in the denominator, hiding one-path maps, and ten games per world was too noisy.
- Naval coverage proved command plumbing, not AI invasion execution; online diplomacy had no D1 roundtrip test.
- All of those are fixed and the gates pass. No gameplay balance change is retained. The remaining work is harness typechecking, CI wiring, the player-slot start decision, and a maintainability split.

---

## 1. Executive summary

The simulation review found that several benchmark numbers were not measuring what the documentation claimed:

- Human-path results were not trustworthy: rejected proxy orders were silently discarded, the proxy could submit knowingly stale trades, and the expected-path check accepted a single on-path win.
- So-called seat rotation was not a seat permutation. Rivals were passed through the hotseat `otherPlayers` path, which gives them human starts (no starting pottery, no starting warrior queue), so rotated games used different rules from the standard baseline.
- Map path dominance was diluted by unresolved games, and the 10-game-per-world sample was too coarse to be a stable gate.
- Naval coverage tested command plumbing, not whether the AI actually planned and executed an overseas invasion.
- Online diplomacy had no end-to-end test through the Pages worker and D1.
- America appeared to concentrate the rotated metagame, but that was largely the broken rotation. With the corrected harness and the original 240 interest cap, the rotated gate passes at 49% economic; no balance change is retained.

After fixing those measurement problems, the gates pass:

| Gate | Result |
| --- | --- |
| Standard 50-game | **45/50** resolved: 22 economic, 10 tech, 10 cultural, 3 domination; median **T170**; **3.851 ms**/AI turn; **0 rejects** |
| Rotated 50-game | **47/50** resolved: 23 economic (49%), 10 tech, 13 cultural, 1 domination; median **T170** |
| Rotated civ wins | America 16, Greece 12, England 8, Rome 6, Mongolia 4, Egypt 1 |
| Rotated seat wins | seat 0: 14/47; seats 1–5: 4, 7, 4, 10, 8 |
| Pangaea 20 | 16/20: 10 economic (62.5%), 4 cultural, 2 tech |
| Archipelago 20 | 20/20: 14 economic (70%), 4 tech, 2 cultural |
| Frontier 20 | 18/20: 7 cultural, 7 economic, 3 domination, 1 tech |
| Human suite | 8/8 archetype cells, **0 rejects**, every human win on its intended path |
| Automated tests | sim-core **305/305**, web **41/41** |
| Typechecks | all workspace packages pass |

---

## 2. What is already implemented (review this, do not redo)

### 2.1 Truthful human-path and rejection measurement

Files:

- `packages/sim-core/bench.ts`
- `packages/sim-core/test/operations.test.ts`
- `packages/sim-core/test/outcomeTargets.test.ts`
- `docs/simulation-outcomes.md`

Changes:

- `runHumanProxyTurn` records every rejected command and returns the rejects to the batch runner.
- Any human-suite cell with a rejected order fails. Final human suite has zero rejects.
- The proxy checks `validateDealTerms` before accepting a pending trade, so stale offers are declined instead of submitted into a rejection.
- Peace offers are guarded by `peaceBlock`; delegations by `courtActionBlock`.
- All `chebyshevDistance` calls pass map width, removing `NaN` distance comparisons.
- AI timing excludes human seats.
- Purchased naval units resolve through `UNIT_PURCHASED.unitId`; the earlier dead `unitTypeId` lookup is gone.
- The expected-path gate now requires **every** human win in a cell to be on the archetype's intended path. The old gate accepted one on-path win and ignored the rest.

### 2.2 Real seat rotation

Files:

- `packages/sim-core/src/systems/mapgen.ts`
- `packages/sim-core/bench/rotation.ts`
- `packages/sim-core/bench.ts`
- `packages/sim-core/test/campaignSetup.test.ts`
- `packages/sim-core/test/rotation.test.ts`

`createInitialGameState` gained two optional parameters:

```ts
createInitialGameState(
  seed, width, height, civCount, player, difficulty, options,
  otherPlayers, // hotseat humans, existing semantics
  aiRivals,     // AI-only roster seed
  playerSeat,   // index of the player in the final roster
)
```

`aiRivals` seeds the roster without marking those civs human, so they keep pottery and their starting warrior queue. `playerSeat` moves the player to the requested index after the roster is filled. The benchmark builds the full rotated six-civ roster from `CIV_LIST`, passes the other five through `aiRivals`, and sets `playerSeat` to the rotation offset. The whole roster now permutes; it is not a seat-zero-only swap.

`campaignSetup.test.ts` covers the mapgen contract: player at seat 3, all six civs present, every rival has pottery and a warrior in its capital queue, and the player does not. `rotation.test.ts` covers the benchmark helper: every game selects a different player, and each returned roster contains all six civs exactly once. `runBatch` also asserts at runtime that exactly one civilization has the player start and that the rotated player lands in the requested seat, so the old all-human-rival bug fails immediately.

`--rotate` requires `--civs 6` and fails with a clear error otherwise instead of throwing `Invalid player seat` from map generation.

### 2.3 Map gate

Files:

- `packages/sim-core/src/simulation/outcomeTargets.ts`
- `packages/sim-core/bench.ts`
- `packages/sim-core/test/outcomeTargets.test.ts`

- Added `MAP_OUTCOME_TARGETS` (70% resolution, 2 paths, 70% maximum path share, median 140–200, 10 ms) and `ARCHIPELAGO_OUTCOME_TARGETS` (80% share because its economy is trade-driven).
- Path dominance is now `wins / resolved`, not `wins / all games`. Unresolved games can no longer hide a one-path map.
- Map suite rotates seats and defaults to **20 games per world** (60 games total).
- Rows include per-civ and per-seat winner counts.
- The old 10-game probe was not stable: the corrected permutation initially produced Pangaea 6/8 economic (75%), but the 20-game probe is 10/16 economic (62.5%). Twenty games is now the floor; do not reduce it back to ten.

### 2.4 Naval and diplomacy coverage

Files:

- `packages/sim-core/test/operations.test.ts`
- `apps/web/test/pages-worker.test.ts`

- Added a command-level embark → sail → disembark → capture test.
- Added a real `runAiTurn` naval-invasion test using two different land units so the AI forms a valid army; it captures on the third forced Rome turn with no rejected orders.
- Added an end-to-end `/turn` diplomacy roundtrip: seed contact, propose friendship, verify wrong-seat 409, reload from D1 as the guest, accept the offer, reload as the host, verify the friendship expiry and empty inbox.

### 2.5 Balance experiment (reverted)

- America's interest cap remains **240**; the player-facing trait still says `up to 240g`.
- Three balance levers were tested against the corrected harness: removing Expansionist's economic affinity, lowering its expansion multiplier from 1.45 to 1.25, and lowering the interest cap to 120. The first moved America's wins to cultural, the second changed nothing because the settler discount saturates the expansion score, and the cap passed every gate at 240 as well. All three are reverted; the branch contains no gameplay balance change.
- The apparent concentration was largely the rotation bug. At cap 240 the corrected rotation is 23/47 economic (49%) and the standard gate is 22/45 (49%).

### 2.6 Scripts and docs

- `package.json` adds `sim-bench-maps`.
- `docs/simulation-outcomes.md` documents the standard/rotated/map/human gates, final numbers, rotation semantics, and the player-slot caveat.
- The standard baseline is documented as a player-seat baseline, not a pure AI mirror (see open item P0-3).

---

## 3. Open findings and proposed changes

> **Status (statecraft branch):** P0-1, P0-2 and P0-3 are implemented.
> P0-1: `tsconfig.bench.json`, `@types/node`, and `typecheck:bench` (run by the
> package `typecheck`). P0-2: `pnpm verify:sim` and `.github/workflows/sim-gates.yml`
> (PRs run standard, rotated and map gates; the nightly run adds the human suite;
> JSON logs upload as an artifact). P0-3: Option A, `bench/startPolicy.ts`. With no
> proxy the player slot gets the AI start; with a proxy it gets the player start.
> Runs report `startPolicy` and `test/startPolicy.test.ts` pins it. The gameplay
> rules also changed (see [ai-statecraft.md](ai-statecraft.md)), so the section 1
> numbers are superseded by [simulation-outcomes.md](simulation-outcomes.md).

Ordered by value. Each item states the finding, the proposed change, and acceptance criteria.

### P0-1 — Put the benchmark under typechecking

**Finding.** `packages/sim-core/bench.ts` is excluded from `packages/sim-core/tsconfig.json` (`include: ["src", "test"]`). The missing width argument and dead `unitTypeId` field that distorted earlier measurements survived precisely because this file is not typechecked. The known `VictoryPath` cast is fixed, but the file remains unprotected.

**Proposed change.**

1. Add `@types/node` as a devDependency of `@meridian/sim-core` (the benchmark imports `node:assert/strict`, `node:perf_hooks`, and `node:util`).
2. Add `packages/sim-core/tsconfig.bench.json` extending the package config with `types: ["node"]`, `noEmit: true`, and `include: ["bench.ts", "src/**/*.ts"]`.
3. Add `"typecheck:bench": "tsc --noEmit -p tsconfig.bench.json"` to the sim-core package and run it from the package's `typecheck` script.
4. Fix any errors the new check exposes; do not add blanket `any` or `@ts-ignore`.
5. Add a short comment at the top of `bench.ts` explaining that it is Node-only and checked by the bench config, not the browser package config.

**Acceptance.**

```sh
corepack pnpm --filter @meridian/sim-core typecheck:bench
corepack pnpm --filter @meridian/sim-core typecheck
```

Both exit 0. Deliberately reintroducing a missing `chebyshevDistance` width argument must fail the check.

### P0-2 — Wire the long gates into CI

**Finding.** The standard 50-game gate, rotated gate, map suite and human suite are manual commands. A path or map regression is caught only when someone remembers to run them. The audit recommended CI coverage, and `docs/simulation-outcomes.md` documents commands rather than a verification pipeline.

**Proposed change.**

- Add a root script such as `"verify:sim": "pnpm sim-bench --games 50 && pnpm sim-bench --games 50 --rotate && pnpm sim-bench-maps"`.
- Keep the human suite as a scheduled/nightly job (it takes roughly four minutes and is the most expensive), or add it to the same job if the CI budget allows.
- Add a dedicated `.github/workflows/sim-gates.yml` that installs with the pinned package manager, runs `pnpm test`, `pnpm typecheck`, and `pnpm verify:sim`. The repo already has `deploy-pages.yml`, `deploy-web.yml`, `release.yml` and `check-windows-release.yml`; keep release/deploy concerns out of the new gate workflow.
- Upload the JSON output of each suite as a build artifact so failures can be compared without rerunning.
- Do not make the CI gate depend on a developer's local `/tmp` logs.

**Acceptance.** A pull request that breaks the standard path distribution or a map gate fails CI with the failing target in the log, not only in a locally produced file.

### P0-3 — Decide and enforce the player-slot start model

**Finding.** The standard gate is now documented as a player-seat baseline, which matches the code, but the benchmark is often described as an AI simulation. The player-slot civilization is created with the normal player start: `activeTechId` is `null` and its capital has no starting warrior queue. `bench.ts` then flips `isHuman` to false for the no-proxy run, but it does not restore the AI start. At Prince the practical difference is mainly a delayed first tech choice, but the baseline is a hybrid, and the civ×seat matrix is confounded by it for the one-sixth of games where the player-slot civilization occupies each seat.

**Proposed change — choose one, explicitly.**

**Option A (recommended if the gate is meant to be pure AI):** add an explicit start-policy option, for example `playerStart: 'human' | 'ai'` on `CampaignOptions` or a dedicated benchmark argument. Use the same pottery/starting-warrior path as rivals when the benchmark runs without a proxy. Rerun standard, rotated and map suites and rebaseline the documentation. This will change the numbers and may expose or remove concentration; do not mix it with balance changes in the same commit.

**Option B (keep the current meaning):** rename the baseline to "player-seat baseline", keep the human start, and document that the player slot is a player seat wherever the rotation places it. Do not call it AI-only. This is the smaller change and preserves the existing gate, but the civ×seat matrix must not be read as pure AI strength.

Whichever option is chosen, add a test that asserts the intended start policy so a future refactor cannot silently flip it.

**Acceptance.** The selected policy is visible in one named option or one named baseline; docs and JSON diagnostics use the same term; a test fails if the player slot gets the wrong start policy.

### P1-1 — Split the benchmark monolith

**Finding.** `bench.ts` is about 760 lines and owns CLI parsing, the ~350-line human proxy, batch execution, invariant checking, every summary projection, the human suite, the map suite and the assertions. It is the least reviewable and least testable part of the simulation work.

**Proposed change.**

- `packages/sim-core/bench/humanProxy.ts`: `runHumanProxyTurn` and its private helpers.
- `packages/sim-core/bench/runBatch.ts`: `runBatch`, `verify`, and the battle/turn loop.
- `packages/sim-core/bench/summarize.ts`: one `summarize(victories)` that derives `victoryTypes`, `civPaths`, `civSeatWins`, `seatWins`, `humanPaths`, medians and earliest wins.
- `packages/sim-core/bench/suites/standard.ts`, `maps.ts`, `human.ts`: suite-specific row/failure formatting.
- `bench.ts`: argument parsing and dispatch only.

Preserve the JSON field names and the seed/game loop exactly. Before and after the refactor, run the same seeds and compare the JSON output; the only acceptable difference is formatting or key order, not a number.

**Acceptance.** The extracted modules are imported by the CLI, not duplicated. For the same flags and seeds, all deterministic fields (winner per game, victory turn, path, civ/seat tallies, reject counts and outcome target result) are equal before and after the refactor; timing fields (`averageAiTurnMs`, map `turnMs`) are excluded from the comparison. A unit test covers `summarize` with a small synthetic victory list.

### P1-2 — Replace the ten-argument game-creation API

**Finding.** `createInitialGameState` now has ten positional parameters, two of them benchmark-oriented. That is easy to call incorrectly and exposes benchmark mechanics in a public simulation API.

**Proposed change.**

- Introduce a `NewGameConfig` object with `seed`, `width`, `height`, `civCount`, `player`, `difficulty`, `options`, `otherPlayers`, `aiRivals`, `playerSeat`.
- Keep the existing positional function as a thin compatibility wrapper or migrate every caller and delete it.
- Move the benchmark-only roster permutation into a `bench` helper rather than making it part of the normal game API.
- Add tests for invalid seats, duplicate rivals, and a roster shorter/longer than `civCount`.

**Acceptance.** Every migrated call site uses the config object, with the compatibility wrapper as the only positional entry point; every `createInitialGameState` call still produces identical states for the same inputs.

### P1-3 — Investigate the seat-0 advantage

**Finding.** In the rotated 47-game sample, seat 0 wins 14 games (30%), while seats 1–5 win 4, 7, 4, 10 and 8. The player seat rotates through all six positions, so this is a map-position effect, not simply the human-start slot. It is still worth measuring rather than assuming it is noise, and it should be checked again after P0-3 changes the start policy.

**Proposed change.**

- Resolve P0-3 first; the player's start policy can affect the one-sixth of games where it occupies a given seat.
- Run a larger rotated sample (for example 200 games) and report a confidence interval for seat share, not just point counts.
- If seat 0 remains overrepresented, inspect start placement and terrain fairness in `mapgen.ts` (the `starts` grid and capital-site selection). Do not "fix" it by adding a seat weight to the victory evaluator.
- Add `maxSeatShare` to the rotated diagnostics only if the larger sample supports a stable threshold; a 10–50 game sample is too small for a hard gate.

**Acceptance.** The larger run distinguishes noise from a real positional edge; any mapgen change includes a seeded before/after distribution and does not merely move the winner to another seat.

### P2-1 — Remove duplicated naval fixtures

**Finding.** `operations.test.ts` gained about 186 lines, with two nearly identical island setups for the command-level and AI-level invasion tests.

**Proposed change.** Extract a shared `buildIslandInvasionFixture()` helper that returns the state, the coastal city, the target island city, and the army units. Keep both tests: one proves the command sequence, one proves AI execution. The helper must not hide the distinct assertions.

**Acceptance.** The command test fails if embark/sail/disembark/capture regresses; the AI test fails if `runAiTurn` stops planning or executing the invasion. The fixture exposes distinct setup state rather than a shared mutable state object.

### P2-2 — Keep unrelated working-tree changes out of the branch commit

**Finding.** The working tree contains modified `docs/readme-city.jpg`, `docs/readme-tech.jpg`, and untracked `apps/web/scripts/__pycache__/`. They are unrelated to the simulation work.

**Proposed change.** Do not stage or commit them with this branch. If they are intentional, handle them in a separate commit; if they are generated, add the cache directory to `.gitignore` and restore the images from `main` only after confirming the owner wants that.

---

## 4. Verification commands

Run from the repository root with the pinned package manager:

```sh
corepack pnpm --filter @meridian/sim-core test
corepack pnpm --filter @meridian/web test
corepack pnpm -r typecheck
corepack pnpm sim-bench --games 50
corepack pnpm sim-bench --games 50 --rotate
corepack pnpm sim-bench-maps
corepack pnpm sim-bench-human --games 10
git diff --check
git diff main...HEAD --check
```

Expected current results are in section 1. The standard and rotated commands fail on any rejected command, any outcome-target miss, or any map profile miss. The human command fails on any rejected order or any win outside the archetype's path.

The implementation run's JSON logs are local and not committed; rerun the commands above for a fresh distribution. The expected current numbers are in section 1.

---

## 5. Suggested review order for Claude

1. Read `docs/simulation-outcomes.md` and this document.
2. Review `packages/sim-core/src/systems/mapgen.ts` (`aiRivals`, `playerSeat`) and `campaignSetup.test.ts`; confirm the rotation contract before trusting any seat number.
3. Review `bench.ts` changes for the human proxy reject path, expected-path gate, map denominator, and rotation wiring.
4. Review `outcomeTargets.ts` and its tests; confirm dominance is `wins / resolved`.
5. Review `operations.test.ts` and `pages-worker.test.ts`; confirm they exercise execution and persistence, not just schemas.
6. Confirm the reverted America experiments left no balance or content change behind.
7. Implement P0-1 and P0-2 first. Do P0-3 before any further balance tuning. Split the bench only after the typecheck and CI safety net exists.

Do not weaken a target, delete a rejection assertion, or route rivals through `otherPlayers` to make a gate pass. If a gate fails, report the distribution and the smallest change that explains it.

---

## 6. Branch state

The work is on `feature/simulation-gaps`, branched from `main` at `137dcf3` and pushed to `origin/feature/simulation-gaps`. The branch commits contain only the simulation/test/docs files listed above. The unrelated image edits and `apps/web/scripts/__pycache__/` are intentionally excluded. No release has been published.

Fetch it in another checkout with `git fetch origin && git switch feature/simulation-gaps`. The branch is ready for review; do not rewrite the pushed commits after handing it off.
