# Simulation outcome targets

The simulation suite is the game's balance harness. Victory conditions are measured
as a distribution, not as a promise that every seed finishes.

The bench plays games in parallel worker processes, one per physical core by default
(`--jobs N` overrides; `--jobs 1` runs serially). Games are independent and seeded, so the
merged result is identical to a serial run; only the timing figures vary. Progress lines go
to stderr and the JSON report to stdout. A 50-game gate takes about 40 seconds on a 12-core
machine.

## Balance pass baseline · after v2.0.13

**Player profiles at computer-court strength.** The old economist, scholar and balanced proxies settled four or five cities and kept one defender per city. On ten Prince maps the balanced proxy lost every city in six games, while the AI playing Rome from the same seat held 6 to 22 cities and won two. The three peaceful profiles now answer diplomacy as a player would and hand every other decision to the AI held to their victory path (`runAiTurn(state, undefined, { plan })`). The rusher and exploiter keep their scripts.

**Prince target.** Prince is an even match, so a six-court game gives an equally skilled player about one win in six. The peaceful Prince cells now run 20 games each with a 15% floor. Each cell reports a 95% Wilson interval. Whether real players win more often than that depends on outplaying the AI and is checked in playtests.

| Prince, 36×36, six courts, 20 games | Wins | 95% interval |
| --- | ---: | --- |
| Economist | 1 | 0.01–0.24 |
| Scholar | 7 | 0.18–0.57 |
| Balanced cultural | 1 | 0.01–0.24 |

200 rotated reference games (44×28, seeds 2026–2225) resolved 186. Paths: cultural 72, economic 63, spaceflight 40, domination 11. Civilizations: Egypt 66 (35%), America 43, Greece 36, England 18, Mongolia 16, Rome 7. Seats 0–5 won 41, 31, 14, 33, 28 and 39. Every civilization rotates through every seat, so seat 2 winning half its share is a map-position effect.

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
