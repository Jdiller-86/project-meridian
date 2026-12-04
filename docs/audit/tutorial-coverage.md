# Tutorial coverage

First campaign opens on the selected settler. Its survey describes the first citizen’s visible plot and its yields. After founding the capital and choosing production and research, the player can move their Warrior from the turn hub. The second turn shows production and research progress, and the third returns the choice of direction to the player. The optional map tour can also be replayed from Settings. Field notes appear beside the action they describe and can be dismissed individually. The Meridian Codex is searchable from the title screen and during play, including when tutorial hints are off.

This inventory follows the player commands in `packages/sim-core/src/commands/types.ts`. The last column names the Codex article where a player can look up the rule. When changing an order, check its field note, its article and the labels on the control that issues it.

| Player decision | Commands reviewed | Where to learn it |
| --- | --- | --- |
| Start a turn, consult advisors, review outstanding orders | END_TURN | Playing a turn |
| Move, cancel a march, scout unknown territory | MOVE_UNIT, CANCEL_MOVE, SET_AUTO_EXPLORE | Movement and exploration |
| Rally units, march a stack, merge an army | RALLY_UNITS, FORM_ARMY | Group orders and armies |
| Attack, shoot, besiege, refit | ATTACK_TILE, UPGRADE_UNIT | Combat and defense |
| Hold ground, heal, return to duty | FORTIFY_UNIT, REST_UNIT, WAKE_UNIT | Rest, healing and fortification |
| Board a ship, unload, cross coasts and oceans | EMBARK, DISEMBARK | Ships and transport |
| Settle, assign citizens, choose a focus, improve or reshape land | FOUND_CITY, TOGGLE_WORK_TILE, SET_CITY_FOCUS, IMPROVE_TILE, TERRAFORM_TILE | Founding and growing cities, Earthworks |
| Build, reorder or buy production | SET_PRODUCTION, QUEUE_PRODUCTION, EDIT_QUEUE, RUSH_BUY, BUY_UNIT | Production and rush-buying |
| Send or recall a caravan, commission a railway | SEND_CARAVAN, RECALL_CARAVAN, COMMISSION_RAILWAY | Resources, roads and railroads |
| Research, enter an era, adopt or defer a government | SELECT_TECH, ACKNOWLEDGE_ERA, ADOPT_GOVERNMENT, DEFER_GOVERNMENT | Research and eras |
| Negotiate, exchange goods or charts, make friends or enemies | TRADE_DEAL, DECLARE_WAR, OFFER_PEACE, OFFER_ALLIANCE, SEND_DELEGATION, DECLARE_FRIENDSHIP, DENOUNCE | Diplomacy and trade |
| Assign a spy mission | SPY_MISSION | Diplomacy and trade |
| Pin victory goals, launch a spaceship, read results, continue a conquest | LAUNCH_SPACESHIP, CONTINUE_CONQUEST | Winning the game |

## Mechanics that do not need a separate command

| What the player encounters | Where to learn it |
| --- | --- |
| Civilization traits, starting forces, map setup, difficulty and seeds | Campaign setup, Playing a turn, civilization entries |
| Selection, garrisons, keyboard controls, fog, visible sites and exploration rewards | Map tour, Playing a turn, Movement and exploration, site entries |
| Food, happiness, build requirements, unit roles, upkeep, trade income and treasury | City ledgers, Gold, unit and building entries |
| Resource reveal and supply, resource markers, rail freight, blocked routes | Resources, roads and railroads, resource entries |
| Culture, borders, loyalty pressure, garrisons, Great People and flips | City loyalty survey, Culture, borders and loyalty |
| Insights, research discounts, faction bonuses, unit unlocks and upgrades | Research and eras, era dispatch, technology and unit entries |
| Terrain defense, veteran ranks, withdrawal, city militia and camp guards | Combat forecast, Combat and defense, terrain entries |
| Victory stages, peaceful city programs, final conditions and historical comparisons | Victory screen, Winning the game, final campaign report |
| Scenario-specific objectives and suggested first orders | Scenario atlas, map tracker, Playing a scenario |
| Hot seat, room codes, AI seats, turn handoff and resuming a room | Multiplayer, Multiplayer and hot seat |
| Saved games, import and export, map layers, sound, compatibility graphics and tutorial preferences | Playing a turn, map tour, Settings |

The scenario guide takes its objectives and first orders directly from the scenario definitions. The Codex reference tests check every unit, research choice, government and scenario, along with article links. Browser tests exercise the tour, dismissal, resume, nested Codex navigation, growth improvements, paid earthworks, and the era and government briefings.
