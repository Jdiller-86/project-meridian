# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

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

The source of truth is `AI_OUTCOME_TARGETS` in
`packages/sim-core/src/simulation/outcomeTargets.ts`. The v1.88.1 50-game reference run resolved
49/50 games (98%). Economic victories accounted for 21 wins, cultural for 19,
spaceflight for six and domination for three. The median victory turn was 166.

`--rotate` shifts the full roster one starting position per game. Over six
games every civilization plays each position once. The designated player seat
advances after each six-game cycle. In AI-only runs all six slots receive the
AI opening, including difficulty-adjusted starting gold. A proxy keeps the
player opening in its designated seat.

```sh
corepack pnpm sim-bench --games 50 --rotate
```

The rotated suite records wins by civilization and seat. The v1.88.1 reference resolved 45/50
games (90%) at a median of turn 167. Economic victories accounted for 20 wins,
cultural for 11, spaceflight for eight and domination for six. America won 16
games, Egypt 11, Greece six, England and Mongolia five apiece, and Rome two.

Domination is deliberately rare on a six-civ standard map. The AI evaluates its
original-capital share, stages multi-unit operations, builds siege weapons and scores
the capital objective when it commits to conquest, but it still has to win the war in
front of it. The standard gate therefore does not make the whole suite hostage to a
rare conquest seed (3/50 in v1.88.1). Conquest gets a deterministic integration test instead:

`packages/sim-core/test/domination.test.ts` runs a six-civ campaign on seed 2062 and
requires the AI to finish by taking all six original capitals, while
`packages/sim-core/test/operations.test.ts` covers overseas `naval_invasion` planning.
The four-civ human-rusher cell is the player-facing half of the same check.

## AI behaviour targets

The outcome gates say whether games finish and how the paths are spread. They
do not say whether the AI is any good. These targets measure the AI itself and
are enforced on 50-game AI-only runs. The table records v1.88.1 (`AI_BEHAVIOR_TARGETS` and
`evaluateBehaviorTargets` in `outcomeTargets.ts`):

| Measure | Target | Standard | Rotated |
| --- | --- | --- | --- |
| Share of resolved games won by one civilization (rotated runs only) | at most 40% | — | 36% (America) |
| Civilizations with at least one win | at least 4 | 6 | 6 |
| Civilizations winning by two or more paths (adaptive, not scripted) | at least 2 | 5 | 2 |
| Civilizations eliminated per game (contested, not an extinction event) | at most 2 | 1.24 | 1.52 |
| AI war declarations per game (rivals use force, not only building) | at least 2 | 13.6 | 13.2 |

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
siege weapons, fights for scouted original capitals and seeks peace after it
has taken a rival's last objective. In v1.88.1 the four-civ Prince conquest proxy won
2/20 games. The economist, scholar, balanced and exploiter proxies each won
1/10 on six-civ Continents.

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

The v1.88.1 rotated probe resolved 16/20 Pangaea games, 18/20 Archipelago games and
18/20 Frontier games. Pangaea split its wins across all four paths. Economic
victory led on Archipelago (9/18) and domination led on Frontier (9/18).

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
five-turn flight, 12,500 gold plus five World Bank turns, 15 cultural milestones plus
the United Nations. A 150-turn cutoff measures mostly pre-victory positions. An earlier reference batch produced 3/50 wins by turn 150 and 45/50 by turn 200.

Domination now requires all **original capitals**, not every ordinary town. This keeps
the objective legible and achievable without turning a six-civ game into a city-sweep.
