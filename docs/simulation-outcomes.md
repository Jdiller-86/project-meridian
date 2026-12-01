# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

## Standard player-seat gate

```sh
corepack pnpm sim-bench
```

Defaults: 50 games, 200 turns, six civilizations, 44x28, Prince. No proxy issues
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

The source of truth is `AI_OUTCOME_TARGETS` in
`packages/sim-core/src/simulation/outcomeTargets.ts`. The current 50-game run resolves
47/50 (94%): 20 cultural (43%), 16 economic, 6 tech, 5 domination; median turn 167;
about 7 ms per AI turn (run beside the rotated suite). These numbers follow the
statecraft rules and AI in [ai-statecraft.md](ai-statecraft.md); earlier figures
in this file's history describe the previous rules.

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
civilization-by-seat winner matrix. The current rotated run resolves 42/50 (84%)
with 16 economic, 16 cultural (38%), 6 tech and 4 domination wins; median turn 166.
Egypt wins 16 (38%), America 9, Rome 5 (by all four paths), England 4, Greece 4,
Mongolia 4; three civilizations win by more than one path. In the unrotated baseline Egypt always
sits in seat 1 and wins more often, so civilization strength is judged only on
rotated runs.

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

## AI behaviour targets

The outcome gates say whether games finish and how the paths are spread. They
do not say whether the AI is any good. These targets measure the AI itself and
are enforced on 50-game AI-only runs (`AI_BEHAVIOR_TARGETS` and
`evaluateBehaviorTargets` in `outcomeTargets.ts`):

| Measure | Target | Standard | Rotated |
| --- | --- | --- | --- |
| Share of resolved games won by one civilization (rotated runs only) | at most 40% | — | 38% (Egypt) |
| Civilizations with at least one win | at least 4 | 5 | 6 |
| Civilizations winning by two or more paths (adaptive, not scripted) | at least 2 | 4 | 3 |
| Civilizations eliminated per game (contested, not an extinction event) | at most 2 | 1.60 | 1.58 |
| AI war declarations per game (rivals use force, not only building) | at least 2 | 13.3 | 13.8 |

The human suite adds targets for how rivals treat a real player
(`HUMAN_RELATION_TARGETS`, checked on the peaceful Prince cells): a peaceful
player is attacked between 0.5 and 6 times a game, wars on the player end
(at least one peace treaty per two declarations), and leaning on known abuses
(the `exploiter` proxy: war/peace cycling, ignoring upkeep, festival spam) beats
honest balanced play by at most 0.3 win rate. Each cell reports `humanRelations`:
wars on and by the player, tribute demands and payments, turns of refused peace,
treaties signed and bought, wars from defensive pacts, and cities lost and taken.

Current human suite (10 games per cell, 20 for the Prince conquest cell): every
cell passes. Prince economist 0.1, scholar 0.1, balanced 0.1, rusher 0.2,
exploiter 0.1. A peaceful Prince player sees 1.8 to 4.2 AI wars per game and signs
at least as many peace treaties.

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

## Why 200 turns

The last steps of the slow paths are intentionally back-loaded: four modules plus a
five-turn flight, 15,000 gold plus five World Bank turns, 15 cultural milestones plus
the United Nations. A 150-turn cutoff measures mostly pre-victory positions. At 150
the previous suite produced 3/50 wins; at 200 it produces 45/50.

Domination now requires all **original capitals**, not every ordinary town. This keeps
the objective legible and achievable without turning a six-civ game into a city-sweep.
