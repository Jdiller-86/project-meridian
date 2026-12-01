# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

## Standard player-seat gate

```sh
corepack pnpm sim-bench
```

Defaults: 50 games, 200 turns, six civilizations, 44x28, Prince. No proxy issues
commands. The player slot still gets the normal player start (no starting
pottery or warrior queue); the other five are AI starts, so this is a player-seat
baseline rather than a pure AI mirror; the player-slot start is visible wherever
rotation places that slot. The benchmark fails if any target below is missed.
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

The source of truth is `AI_OUTCOME_TARGETS` in
`packages/sim-core/src/simulation/outcomeTargets.ts`. The current 50-game run resolves
45/50: 22 economic, 10 tech, 10 cultural, 3 domination; median turn 170 (about 3.9 ms/turn on a desktop run).

`--rotate` cycles the civilization in the player slot across the six-civ roster.
Rivals keep normal AI starts; only the player slot (which has the normal player
start) rotates, so the standard gate does not measure one civilization fifty
times. Per-civ and per-seat winner counts are printed with every run, including
wins those civilizations take as AI from the other five seats. Use the rotated
command when comparing civilizations; the unrotated default remains the release
baseline.

```sh
corepack pnpm sim-bench --games 50 --rotate
```

Rotation is a gate too: it permutes the full six-civ roster and records the
civilization-by-seat winner matrix. The current rotated run resolves 47/50 with
23 economic (49%), 10 tech, 13 cultural and 1 domination win; median turn 170.
America wins 16 (15 economic, 1 cultural), Greece 12 (10 tech), England 8, Rome
6, Mongolia 4 and Egypt 1. Seat 0 wins 14 of 47, so the matrix also exposes a positional
edge that the unrotated baseline cannot show.

The earlier 59% economic concentration was mostly a harness error: rivals
passed through the hotseat `otherPlayers` path got human starts (no pottery,
no starting warrior). Rotation now uses a separate `aiRivals` roster and a
`playerSeat`, so the five rivals keep normal AI starts. With that fixed, the
original 240 interest cap passes the rotated gate; no gameplay balance change
is retained.

Domination is deliberately rare on a six-civ standard map. The AI evaluates its
original-capital share, stages multi-unit operations, builds siege weapons and scores
the capital objective when it commits to conquest, but it still has to win the war in
front of it. The standard gate therefore does not make the whole suite hostage to a
rare conquest seed (3/50 in the current run). Conquest gets a deterministic integration test instead:

`packages/sim-core/test/domination.test.ts` runs a six-civ campaign on seed 2040 and
requires the AI to finish by taking all six original capitals, while
`packages/sim-core/test/operations.test.ts` covers overseas `naval_invasion` planning.
The four-civ human-rusher cell is the player-facing half of the same check.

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

The current rotated probe passes all three: Pangaea 16/20 (10 economic, 2 tech,
4 cultural), Archipelago 20/20 (14 economic, 4 tech, 2 cultural), and Frontier
18/20 (7 cultural, 7 economic, 3 domination, 1 tech). Pangaea is the tightest
path share at 62.5%, against the 70% cap.

## Human-seat gate

```sh
corepack pnpm sim-bench --suite human --games 10
```

This suite always gives one seat to a human proxy and measures the human result
separately: 36x36 maps, 200 turns, Settler and Prince, four- and six-civ games,
and economist / scholar / balanced / rusher archetypes, ten games per cell. Each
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

## Why 200 turns

The last steps of the slow paths are intentionally back-loaded: four modules plus a
five-turn flight, 15,000 gold plus five World Bank turns, 15 cultural milestones plus
the United Nations. A 150-turn cutoff measures mostly pre-victory positions. At 150
the previous suite produced 3/50 wins; at 200 it produces 45/50.

Domination now requires all **original capitals**, not every ordinary town. This keeps
the objective legible and achievable without turning a six-civ game into a city-sweep.
