# AI statecraft and the rules it plays by

This note explains how computer rivals decide on war, peace, tribute and
alliances. Shared rules such as tribute cooldowns live in
`packages/content/data/balance.json`. The AI's scores and thresholds live
in the planner named in each section.

The model follows the Civilization IV AI (BetterAI lineage) with ideas from
Civilization V and VI: leaders have flavours with a per-match random component,
wars are planned before they are declared, peace is negotiated from war success,
and courts remember what you did to them.

## War planning (`packages/sim-core/src/ai/warPlanning.ts`)

`warDesire(state, civ, target, plan)` scores one possible war. The AI declares
when the score reaches the threshold (10), or a little lower against a civ that
is close to winning. Each factor is shown in the returned `factors` map:

| Factor | What it measures |
| --- | --- |
| Military balance | Leaders add visible enemy troops to an estimate of the forces that could guard charted cities and their unscouted approaches. They use the quality of their own land units to estimate a defender. Until they locate a rival city, they assume parity unless they see a stronger army. Known allies contribute 60% of their estimated strength. |
| Distance | Distance from an own city to the nearest rival city located through scouting or diplomacy. |
| Opinion | The leader's relationship score, excluding denunciations (a warning is not a cause). |
| Lost cities | +3 for every city this civ founded that the target now holds (revanchism). |
| Victory threat | The target is close to any victory and further ahead than the planner: courts gang up on a runaway, but a court that is itself closer to winning keeps racing instead. The triggers (`alarmTriggers` in `systems/diplomacy.ts`): three spaceship modules or a launch, World Bank construction, and an Apollo Program the planner can see are public; three milestones short of a cultural victory and 75% of the economic net worth count only for a court with a delegation at the target's court or an alliance with it (`hasCourtIntel`), the same rule a player follows. When met rivals first count a court as a threat, it receives one `RIVALS_ALARMED` notice naming them and the cause. |
| Target distracted | The target is already at war with another court the leader has met. |
| Other fronts | −4 for each war the planner is already fighting. |
| Spoils | Visible unwalled cities, wonders and strategic resources the leader can identify and lacks at home. |
| Temperament | Personality military flavour, Aggressive style, and this match's boldness. |
| War plan | Victory comes first: a conquest plan seeks wars (+2); a tech, cultural or economic plan avoids wars that do not serve it (−3), unless a rival is about to win. |
| Early peace | No conquest before turn 30, fading in until turn 70. |

Operations (`ai/operations.ts`) can stage an army before a declaration. An
ordinary target must come within two points of the war threshold. A victory
threat gives the planner four points of leeway. A cultural contender can
also stage specifically to capture the United Nations.

A court already at war can send one spare land regiment to occupy a connected strategic deposit. Its scouts must see the approach and identify the resource with their own discovery. A garrison, settler escort or regiment needed to assemble the main assault keeps its assignment. During an active assault, the detachment targets supplies belonging to the same opponent. A visible replacement source makes holding the deposit less attractive. The occupation cuts supply under the same rules that apply to the player. If a garrison sorties while a second defender covers the city, the last defender takes over the watch. A ranged garrison can still fire from the city.

## Temperament and the map (`temperament`, `environment`)

Each leader gets a per-match temperament derived from the game seed and civ id:
a boldness offset for war planning and a lean toward each victory path. It
replays identically from a save but differs between matches, so Rome is not
the same opponent every game.

`environment()` reads the civ's position: no neighbours within 7 tiles turns it
away from conquest and toward science and trade; three or more pushes it toward
conquest; strategic resources arm a war; luxuries and a coastal empire favour
culture and trade. Victory-path scores add both on top of the leader's style.

## Peace (`assessPeace` in `systems/diplomacy.ts`)

Peace is no longer granted on request. The receiving court weighs:

- War score: kills and captures each side has made in this war (capped).
- Coalition strength on both sides, counting only armies the court has seen (`knownPower`).
- War length (weariness) and how many of its own cities are under threat.
- Other wars it is fighting, its opinion of the enemy and its temperament.
- Its victory plan: a conqueror fights on (−3), a builder needs peace to win and wants out (+3).
- Consolidation: a court that has already taken real ground grows content.
- Whether ending the war would hand a near-winner the game.

The result is accept, refuse, or a price in gold. A beaten court that cannot
pay can still buy peace by emptying its treasury. No court talks during the
first few turns of a war unless it is already losing badly. The diplomacy
screen and the advisor show these terms before you offer.

## Victory comes first

The AI is not trying to make the world feel busy; it is trying to win. The
victory planner (`ai/victoryPlan.ts`) picks the path the civ is best placed to
finish, and every diplomatic decision is weighed against that plan: builders
stay out of wars and buy their way out of them, conquerors seek wars and refuse
peace until they have taken real ground, and anyone close to winning loses its
allies and becomes everyone's target, because letting a rival win is the one
outcome every other court is trying to prevent.

Once a court knows another civilization holds the unique United Nations, it
rechecks its cultural plan each turn. A court with at least ten milestones
can target the scouted host city if it has a field force, a route and freedom
to attack under its current treaties. Otherwise it chooses among its remaining
victories and directs research and production toward that goal.

An Aggressive leader's style normally pulls it toward conquest. Once it reaches the
third era holding under a third of the original capitals
(`balance.json` → `plans`), that pull lapses and it weighs the peaceful paths on
their merits, so a stalled conqueror does not spend the late game on a war it is
not winning.

**What a court can see.** Every decision in a computer turn is made from the
court's own view of the world (`aiView` in `ai/utilityAI.ts`): other nations'
units exist only where its sight reaches. Its orders still resolve against the
real map, so a hidden unit can block a move, just as it would for the player.
Opinions of a rival's military read the same estimate as war planning
(`knownPower`). Because a court cannot see the other side's whole army, a peace,
alliance, tribute, trade or friendship proposal (or an offer to the player) can be refused;
that is the other side's answer, not an invalid order. A unit that bumps into hidden troops
stops for the turn. Terrain is not fogged: an AI plans
routes over the true map, because fogged pathfinding made unexplored ocean look
walkable and broke overseas invasions.

A science contender researches University to improve its science output, then
Rocketry so it can build Apollo while researching the later ship technologies.
After Space Flight, it compares when each safe workshop can
finish Life Support. A city can queue it behind a nearly completed ship part
when that gets the ship ready sooner than starting immediately in a slower city.

When enemy forces approach the United Nations or a court has a ship in flight,
its army recalls nearby defenders and holds up to three at the threatened UN
or the launching civilization’s original capital. Ranged defenders can fire
from the garrison. A threatened city that needs an immediate recruit considers
the strongest defender it can afford under its existing treasury policy.

## Alliances, tribute and memory

- **Defensive pacts.** Declaring war on a civ brings its allies into the war. No court signs a pact with a civ about to win, and an ally that pulls ahead toward victory is dropped.
  Declaring war on your own ally is betrayal, remembered by the victim and
  penalised by every witness. A court dissolves an alliance it no longer values.
- **Tribute.** A court with at least twice the coalition strength of a peaceful
  neighbour may demand gold (Aggressive leaders, or anyone on a conquest plan).
  The victim judges that strength from the troops it has seen, so a demand backed
  by an army hidden in the fog is refused.
  Humans can demand tribute too. A refusal is remembered by the demander and
  raises its desire for war, while paying earns its goodwill and the payer's
  resentment.
- **Memory.** Relationship factors now include declarations of war against the
  observer (fading over 40 turns), cities it founded that you hold, and timed
  memories of tribute, betrayal and honoured pacts.

## Rules that make these choices matter

| Rule | Change |
| --- | --- |
| Bankruptcy | When upkeep would take the treasury below zero, the most expensive building is sold. The AI weighs upkeep before it builds. |
| War weariness | A war you declare is felt at once; a war declared on you only after a grace period. |
| Difficulty | Handicaps are percentages of city output. Only the easy player levels add a small flat opening bonus. |
| Combat | Defensive cap 50% (terrain, fortify, garrison archer); walls +50% and palace +15% on top; Veteran +25% at 2 wins, Elite +50% at 5; Army ×2.0; city militia by era 2 / 3.5 / 5.5 / 8. |
| Wonders | A lost wonder race keeps its production for the next order and says so. |
| Production | Orders that can never be built leave the queue with a notice; obsolete units are built as their replacement; waiting orders keep stockpiling. |
| Programs | Each program rests between performances (data: `program.cooldownTurns`): Festival of Arts 6 turns, Trade Fair and Symposium 3. |
| Loyalty | Pressure comes from nearby cities (6 tiles), not whole empires. Allies and friends exert none. A flipped city's garrison marches out instead of defecting. |
| Capitals | The palace moves to the largest city when the capital falls and returns when it is retaken. |
| Food | Starving cities shrink. Science earned with no research chosen is banked. |
| Barbarians | New camps rise in unwatched wilderness until the industrial age; raiders match the leading era and sack towns without holding them. |

## Victory paths, measured against the Civilization series

Meridian's victory set follows Civilization Revolution (domination by capitals,
a spaceship, 20,000 gold plus the World Bank, cultural events plus the United
Nations). Where our paths drifted from what makes those games work, we moved
them back:

| Principle in the series | Meridian before | Meridian now |
| --- | --- | --- |
| A path progresses through the late game, not at one gate: Civ V ties each spaceship part to a different technology; Civ VI spreads space projects across eras; Civ VII scores milestones every age. | All four modules unlocked only with Space Flight, the last and dearest technology, so production could not overlap research. | Fuel and Propulsion with Rocketry (beside Apollo), Habitat with Computers, Life Support with Space Flight. Launch still needs Space Flight. |
| Every path has counterplay to the end: in Civ IV and V, taking the capital destroys a ship in flight. | A launched ship always arrived. | Holding the launching civ's original capital keeps the ship from landing; it lands once its owner retakes the capital. The AI makes that capital its top target and the launcher garrisons it. |
| Theft takes income, not savings: Civ VI's Siphon Funds steals what the targeted district earned during the mission; Civ Rev's economic race has no treasury theft. | Payroll interception took 20% of the whole treasury, punishing exactly the saving an economic victory needs. | It diverts four turns of the targeted city's gold income (capped by era). |
| Conquerors want the prize: the series' AI fights on for capitals. | A court that had taken two cities grew content, conquerors included. | A conquest plan keeps fighting while the enemy's original capital stands. |

Second-order adjustments made with these: rivals now treat three modules (not
two) as a runaway space race, since modules arrive earlier; victory-stage hints,
Codex unlock lists, the Victory panel and mechanics guide describe the staged
modules and the capital risk; tests pin the module techs, the capped income-based
payroll and the grounded launch.

Measured effect (50-game standard and rotated gates, before the capital rule):
tech wins rose from 5 to 6 with launches from turn 157, economic wins rose to
17-18 once saving stopped being punished, and culture fell to about 36%. The
conqueror rule lifted domination to 4-5 and Rome now wins by all four paths.

References: [Victory (CivRev)](https://civilization.fandom.com/wiki/Victory_(CivRev)),
[Civilization Revolution info center](https://civfanatics.com/civrev/infocenter/),
[Victory (Civ6)](https://civilization.fandom.com/wiki/Victory_(Civ6)),
[Civ V spaceship parts](https://www.fandomspot.com/civ5-how-to-build-a-spaceship/),
[Espionage (Civ6)](https://civilization.fandom.com/wiki/Espionage_(Civ6)),
[How Siphon Funds works](https://forums.civfanatics.com/threads/how-siphon-funds-actually-works.622690),
[Civilization VII Ages](https://civilization.2k.com/civ-vii/game-guide/dev-diary/ages).

## Tests

`packages/sim-core/test/statecraft.test.ts` covers each rule and AI decision
above. The benchmark adds an `exploiter` human proxy (war/peace cycling,
ignoring upkeep, festival spam) with a win-rate ceiling in `pnpm sim-bench-human`.
