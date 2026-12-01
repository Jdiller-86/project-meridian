# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

## Standard AI-only gate

```sh
corepack pnpm sim-bench
```

Defaults: 50 games, 200 turns, six civilizations, 44x28, Prince, no human seat.
The benchmark fails if any target below is missed.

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
45/50: 22 economic, 10 tech, 10 cultural, 3 domination; median turn 170 (~5.5 ms/turn).

Domination is deliberately rare on a six-civ standard map. The AI evaluates its
original-capital share, stages multi-unit operations, builds siege weapons and scores
the capital objective when it commits to conquest, but it still has to win the war in
front of it. The standard gate therefore does not make the whole suite hostage to a
single 1-in-50 conquest seed. Conquest gets a deterministic integration test instead:

`packages/sim-core/test/domination.test.ts` runs a six-civ campaign on seed 2040 and
requires the AI to finish by taking all six original capitals, while
`packages/sim-core/test/operations.test.ts` covers overseas `naval_invasion` planning.
The four-civ human-rusher cell is the player-facing half of the same check.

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
`RESPOND_DIPLOMACY_OFFER`.

Do not apply the AI-only win-rate target to the human suite. The human seat changes
the map, turn order, diplomacy and the number of AI competitors.

## Why 200 turns

The last steps of the slow paths are intentionally back-loaded: four modules plus a
five-turn flight, 15,000 gold plus five World Bank turns, 15 cultural milestones plus
the United Nations. A 150-turn cutoff measures mostly pre-victory positions. At 150
the previous suite produced 3/50 wins; at 200 it produces 45/50.

Domination now requires all **original capitals**, not every ordinary town. This keeps
the objective legible and achievable without turning a six-civ game into a city-sweep.
