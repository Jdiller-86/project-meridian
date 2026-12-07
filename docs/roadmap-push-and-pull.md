# Roadmap: push and pull

**Goal:** the late game should feel like the best mainline 4X games. The lead changes hands. Rivals answer a runaway leader. Every victory has a visible race and a way to stop it. Being behind at turn 100 is a problem to solve, not a lost game.

The previous balance passes made each victory path *possible*: 200 AI-only games now split 22–29% per path, and civ win shares sit at 11.5–27.5%. This roadmap makes those games *feel* contested. Rules from `AGENTS.md` still apply:
- Numbers live in data.
- Every mechanic gets Vitest tests before any UI.
- All state changes go through `applyCommand`.

## 0 · Measure tension first

We can't tune "push and pull" without a number for it. Add these to `bench.ts` and report them in every run:

| Metric | Meaning | Target (6 civs, Prince) |
|---|---|---|
| **Lead changes** | Times the projected-fastest finisher changes after turn 80 | ≥ 3 per game |
| **Turn-100 leader wins** | How often the turn-100 score leader ends up winning (also tracked by projected-finish rank) | 35–55% (now: unmeasured) |
| **Photo finish** | Runner-up's projected finish within 10 turns of the winner's | ≥ 40% of games |
| **Stopped victories** | Launched ships grounded/delayed, World Banks paused, UN bids vetoed, conquerors pushed back from the capital goal | ≥ 0.5 per game |
| **Comebacks** | Winner was outside the top two in score at turn 100 (also tracked by projected-finish rank) | 10–25% |
| **Coalition wars** | Wars declared on the projected leader by two or more civs within 10 turns | ≥ 1 per game, ≤ 3 |

Write this baseline into `docs/simulation-outcomes.md` before changing anything. The existing Prince human cells stay as the player-experience gate.

## 1 · Counterplay for every victory path

Each path needs a visible clock and a tool other civs can use against it. The AI must use these tools too, through `losingRace` and `warPlanning`.

| Path | Clock (exists) | New counterplay (data-driven, capped) |
|---|---|---|
| Spaceflight | 8-turn flight | **Sabotage** (extends existing `espionage.ts` sabotage): delays a module or in-flight launch by N turns (capped in `balance.json`). Reuses `courthouse` defense first; add *Mission Control* only if runs show spaceflight needs an independent late-game hardening choice. |
| Economic | 8-turn World Bank | **Embargo** diplomacy action: rivals close trade routes/caravans to the leader, cutting foreign trade income and delaying World Bank progress (capped in `balance.json`). |
| Cultural | UN assembly clock + 16 milestones | **Cultural defence**: `loyaltyPerTurn` on museums/city walls in `buildings.json`. **UN veto**: short timed UN assembly ratification clock where two allied rivals can delay the vote (capped in `balance.json`). |
| Domination | 4 of 6 capitals | **Defensive-pact alliances** (building on existing `honorDefensivePacts` in §2) and **capital occupation loyalty**: a captured original capital loses loyalty while its founder survives, flipping back to the founder if left ungarrisoned. |

Each item gets sim tests, an AI use, and an entry in the advisor and turn report, as `RIVALS_ALARMED` already has.

## 2 · Diplomacy that reacts to the leader

Mainline-style push and pull is mostly diplomacy. Planned changes:

1. **Runaway-leader coalition:** when a court's visible projected finish is clearly ahead (`hasCourtIntel` + public clocks, preserving Phase 4 fog-honesty), trailing courts gain opinion toward each other and lose it toward the leader. Coalition wars against a runaway leader are exempt from `freshlyInvaded`'s pile-on penalty.
2. **Defensive-pact alliances:** build on existing `alliance` defensive pacts (`honorDefensivePacts`) so victims of a conqueror and rivals of a runaway leader actively seek alliances.
3. **Peace with terms:** extend existing `warAims.ts` peace settlements with gold-per-turn / war-reparation terms scaled by war weariness and war score.
4. **Agendas you can read:** each leader shows one or two likes and dislikes, from the personality data (e.g. Mongolia respects strength, Egypt resents culture rivals). Opinion changes name their cause in the diplomacy screen.
5. **Ally requests:** allies ask the player to join wars or embargoes, and refusing costs opinion. The player becomes part of the coalition game.

## 3 · Comebacks without rubber-banding

These keep trailing civs in the game while still rewarding the leader:

- **Tech diffusion tuning:** the existing `research.diffusionPercent` (catch-up from techs known by met civs). Measure its effect on comebacks and consider scaling it with the number of civs ahead.
- **Era dark ages and golden ages:** a civ that falls far behind in an era gets a focused bonus, such as cheaper settlers or faster wonder production. The leader pays slightly higher upkeep for very wide empires.
- **Mid-game shocks:** barbarian uprisings scaled to the leader's border length, and natural events tied to the existing terrain and rivers. They're telegraphed a few turns ahead so they are decisions, not dice rolls.

## 4 · Make the race visible

From the earlier plan's Phase 4, still open:
- **Rival race panel:** for each path, the leading rival you know about (fog-honest: what your intel can see) and its rough turns to finish.
- **Countdown banners** for ship flights, World Bank builds and UN votes, shown to every civ.
- **"Turning points" summary** on the victory screen, from `eventHistory`: lead changes, stopped victories and decisive wars.
- **Playwright tests** for each.

## 5 · Better player proxies (so the gates mean something)

- **Rusher proxy:** today it loses about 2.4 cities a game. It needs to defend its capital, build Armies, use siege units and stop to consolidate. Target: a Prince 4-civ rusher wins 25–45%.
- Raise the Prince human cells to 40–48 games each, so a single game no longer decides pass or fail.
- **Egypt in four-civ games** (33–39 of 80 wins): re-check after §1 and §2. Cultural counterplay should answer it more naturally than a nerf.

## Order of work

| Step | Content | Exit criteria |
|---|---|---|
| 1 | §0 tension metrics, baseline recorded | Numbers in the docs, no balance change |
| 2 | §5 proxies plus larger human cells (40–48 games) | Every Prince cell inside its band at 40+ games |
| 3 | §1 counterplay, one path at a time (spaceflight sabotage first) | Stopped victories ≥ 0.5 per game; path shares stay 15–35% |
| 4 | §2 coalition opinion, alliance seeking, `freshlyInvaded` exemption | Coalition wars 1–3 per game; turn-100 leader wins ≤ 55% |
| 5 | §2 peace terms, agendas and ally requests | Lead changes ≥ 3 per game |
| 6 | §4 race panel, countdowns and turning points | Visual tests pass; one manual playthrough per path |
| 7 | §3 comeback levers, only if comebacks are still under 10% | Comebacks 10–25% |

All phases ship together in a single `v2.6.0` release once verified with A/B self-play, 200-game rotated runs, the human suite, and Playwright tests.
