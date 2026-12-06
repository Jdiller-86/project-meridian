import { BALANCE, BUILDINGS_BY_ID, CARAVANS, RESOURCE_LIST, GOVERNMENTS, SCENARIOS, HEALING, POSITION_DEFENSE, SITE_DEFENSES } from '@meridian/content';
import { ARRIVAL_TURNS, caravanReturns, CULTURAL_TARGET, ECONOMIC_TARGET, TRADE_DURATION } from '@meridian/sim-core';
import { achievementText, perkSummary } from './perks.js';

interface Guide {
  id: string;
  name: string;
  illustration: [string, string];
  introduction: string;
  sections: [string, string][];
  related: string[];
}

export const mechanicsGuides: Guide[] = [
  {
    id: 'turns', name: 'Playing a turn', illustration: ['actions', 'end_turn'],
    introduction: 'Give your cities work, choose a discovery, then decide where your units are needed.',
    sections: [
      ['Start a campaign', 'Choose a civilization to read its starting trait and bonuses for later eras. Starting forces lets you found a capital yourself or begin with an established city. The world preview and difficulty description explain each selection before you start. Use the same seed and setup to revisit a map.'],
      ['At the capital', 'Open your city to see what it is building. Check Research in the header and choose an available technology. Cities contribute production to their own projects and science to the same discovery.'],
      ['In the field', 'Select a unit and use Move to see its reach. When it spends its last move, the next ready unit becomes active. Read the unit card before giving the next order.'],
      ['Read the map', 'Select a city ribbon to manage its settlement or its garrison label to select a stationed unit. Inspect a tile to read its terrain and occupants. The controls above the minimap toggle the grid, yields, resource markers and map effects. Focus the map and use the arrow keys or WASD to pan. Enter inspects the center tile.'],
      ['Ask the High Council', 'Open Advisors and choose an office. Read its recommended order and the reason for it. Follow the proposal to its controls or leave it for later. The advisor portraits beside research, production and improvement choices explain the alternatives.'],
      ['Major events', 'Discoveries, declarations of war and other milestones pause play. Select Acknowledge or press Escape to read the next report and return to your orders. Open Event history beside the map to revisit reports by turn.'],
      ['Save and resume', 'Continue reopens your latest campaign. Use Save game to keep a named position. Load game lets you export a save or import a campaign file on another device. If the map is blank or distorted, open Settings and choose Compatibility renderer. You can also change sound levels and tutorial hints there.'],
      ['Before you end the turn', 'Choose research for your scholars and production for each idle city. Back to map lets you return to these choices later. The turn button points to an open decision or the next unit and counts the remaining actions. Skip turn lets one unit stay in place until its next turn. Select Orders beside the turn button to review the list, see optional decisions or end early.'],
    ],
    related: ['mechanics/movement', 'mechanics/growth', 'mechanics/research', 'mechanics/victory'],
  },
  {
    id: 'movement', name: 'Movement and exploration', illustration: ['codex', 'cat_terrain'],
    introduction: 'Select Move, then choose a destination. The highlighted tiles are within reach this turn. Choose a farther tile to march there over several turns.',
    sections: [
      ['Field spacing and swapping', 'Outside cities, each tile holds at most one military unit so battlefronts stay readable and easy to control. Civilians such as Settlers and Caravans can share a tile with a military escort, and cities can garrison multiple military units for defense. Friendly units can pass freely through each other on a multi-tile march. Moving onto an adjacent ready friendly military unit (highlighted in gold) swaps their places in one click.'],
      ['Read the route', 'The line marks where the unit expects to finish each turn. Roads speed travel, while hills and forests slow it. Timing across unexplored ground is an estimate. The unit continues at the start of your turns and pauses if a friendly unit occupies its stopping square, or stops if an enemy or impassable terrain blocks the route. Select it to change the destination or cancel the route.'],
      ['Cross a mountain range', 'Rifling unlocks Riflemen, the first troops that can climb. Modern Infantry keep this ability. Entering each peak ends movement, even along a railroad. Use a separate order for climbers if the rest of a group must go around. Archers can fire at troops on a peak, and aircraft can fly over the range.'],
      ['Auto-explore with a scout', 'Select a Scout and turn on Auto-explore to chart new ground each turn. It stops when an enemy threatens it or no safe land route leads to a new view. Select the scout again to switch it off or give it a destination.'],
      ['Scout from a hill', 'Most units see two tiles in each direction, or three from hills. Scouts see three tiles on ordinary ground and four from hills. Explored terrain stays on your map when the unit leaves, but you need current sight to track enemy units.'],
      ['Visit a site', 'Look for a survey pennant beside a village or ancient ruins. Enter the tile to collect gold, science, or an insight that reduces the cost of a specific technology or civic. Occupying a barbarian camp pays gold and can also yield science or a new city. Your expedition report records the gift in Event history.'],
    ],
    related: ['units/scout', 'terrain/hills', 'terrain/forest', 'mechanics/roads', 'mechanics/groups'],
  },
  {
    id: 'groups', name: 'Group orders and armies', illustration: ['actions', 'form_army'],
    introduction: 'Open-field tiles hold one military unit (cities can hold multiple garrisons, and civilians can travel with a military escort). You can rally troops across the map or combine three adjacent matching fighters into a single Army.',
    sections: [
      ['Rally across the map', 'Select a unit and choose Rally units. Mark individual units or choose Select military, then choose a destination on the map. On a keyboard, Shift-click friendly troops to add or remove a tile’s units from your selection. Units travel independently and continue in later turns. In the open field, extra military units stage on adjacent open squares around the target; inside a friendly city they garrison together. Selecting a foreign city gathers them on its approaches. Order attacks separately.'],
      ['Escort a civilian', 'When a military unit shares a tile with a civilian such as a Settler, open the unit count on the unit card and choose Move units together. Both follow the route at the slowest member’s pace. Cancel route stops the group.'],
      ['Form an army', `Place three combat units of the same type on the same tile (such as in a city) or adjacent within one tile in the field, then choose Form Army. Wake resting units and unload any cargo first. The three units merge onto the selected unit’s square as one Army with ${BALANCE.combat.armyMultiplier}× base strength and the average veteran rank of its three founding units.`],
    ],
    related: ['mechanics/movement', 'mechanics/combat', 'mechanics/healing', 'mechanics/transport'],
  },
  {
    id: 'combat', name: 'Combat and defense', illustration: ['actions', 'attack'],
    introduction: 'Select a combat unit and hover over a visible foreign unit, its nameplate, or its tile to see your chance to win against the defending unit. You can compare troops at peace or beyond reach. The nameplate names the civilization and tells you whether you are at war, at peace, or allied.',
    sections: [
      ['Experience in battle', `${BALANCE.combat.veteranWins} combat wins earn the Veteran rank (+${BALANCE.combat.veteranBonus * 100}% strength) and ${BALANCE.combat.eliteWins} earn Elite (+${BALANCE.combat.eliteBonus * 100}%). A badly wounded Horseman or Knight can withdraw when fighting an unmounted defender (Tanks do not withdraw). The unit card and combat forecast reflect the stronger unit. An Army keeps the average veteran rank of its three founding units, and upgrades preserve experience.`],
      ['Compare targets', 'When your selected unit can attack this turn, the odds panel marks a target In range and shows its tile coordinates. Hover over another reachable enemy to keep that matchup on screen. Hovering over a more distant unit gives you a temporary comparison.'],
      ['Fire a bow', 'Select an archer and choose Shoot to highlight visible enemies up to two tiles away, including diagonals. Select a red target or choose Fire shot in its forecast. A hit deals up to two HP. The archer stays in place, takes no return damage, and spends its attack even on a miss. A bow shot cannot occupy a city. Artillery can likewise fire from two tiles away.'],
      ['Upgrade a unit', 'Every unit a city trains has an upgrade path. Open its Codex entry to see the research and gold needed for the next step. The last step is a field refit purchased for an existing unit. Each new era opens a review of your forces. Reopen Unit upgrades on the map whenever your troops have researched replacements. Bring them onto your territory with movement left. The review shows each price and any missing resources. An upgrade costs twice the difference in production cost plus 15 gold (2.5 times that for an Army). The unit keeps its health and veteran rank and spends its remaining movement.'],
      ['Choose your ground', `Read the terrain beneath the two strength totals. The target tile determines the bonus, and the displayed strengths and odds already include it. Forests and hills give defenders cover. Ships gain defense in coastal water. Horsemen, knights, and tanks gain attack strength when striking into plains. Terrain, Fortify, and a city’s Archer garrison together add up to ${POSITION_DEFENSE.maximumPercent}% defensive strength. A capital’s palace guard adds ${POSITION_DEFENSE.capitalPercent}% and City Walls add ${BUILDINGS_BY_ID.city_walls!.effects.cityDefenseBonus! * 100}% on top of that cap.`],
      ['City militia and camp guards', `Every city has a militia whose strength grows with its owner’s era (${(SITE_DEFENSES.city.strengthByEra ?? [SITE_DEFENSES.city.strength]).join(' / ')}) and ${SITE_DEFENSES.city.hp} HP. A camp has guards of strength ${SITE_DEFENSES.camp.strength} and ${SITE_DEFENSES.camp.hp} HP. Stationed units fight first, and cities can hold multiple defenders. Keep a combat unit beside a city to maintain the siege; otherwise its militia recovers 1 HP at the end of its owner’s turn. Archers and Artillery can wear it down from two tiles away, while a ground unit must occupy the city to capture it (aircraft cannot capture cities).`],
      ['Attack a settlement', 'Select a combat unit and click a visible foreign unit or city in striking distance. At peace, you can review the consequences and choose Attack now to start a surprise war. Melee units must be adjacent and ranged units can fire from two tiles away. Barbarians are already hostile. Defeat the defenders to take a city. Conquered cities begin at 50 loyalty. If you take a civilization’s capital, its palace moves to its largest remaining city. Taking an established civilization’s last city eliminates it and disbands its remaining forces. Each battle won and city taken adds to your war score, which the enemy court weighs when you discuss peace.'],
      ['Barbarians', `Barbarian camps keep appearing in unclaimed land that no civilization can currently see, at least ${BALANCE.barbarians.minimumCityDistance} tiles from any city, until some civilization reaches the Modern era. Camps send out raiders armed for the leading era. A raider that defeats a city’s defenders sacks it (gold, one citizen and the work in progress) but cannot hold it. Clear a camp to stop its raids and collect its reward. Keeping explored land in view also keeps new camps away.`],
    ],
    related: ['terrain/forest', 'buildings/city_walls', 'mechanics/groups', 'mechanics/healing', 'mechanics/diplomacy', 'mechanics/borders'],
  },
  {
    id: 'healing', name: 'Rest, healing and fortification', illustration: ['actions', 'rest'],
    introduction: 'A wounded unit can hold a defensive position or spend its remaining moves to recover faster.',
    sections: [
      ['Rest a wounded unit', `Choose Rest while the unit has movement left. Rest ends fortification and adds ${HEALING.restBonusHp} HP to each turn of healing. The unit leaves the ready-unit rotation until it reaches full health or you choose Wake. Waking it does not refund spent movement.`],
      ['Hold a position', `Fortify spends the unit’s remaining movement for up to ${POSITION_DEFENSE.fortifiedPercent}% extra defensive strength. Fortified units heal each turn. A unit that keeps its full movement allowance also heals.`],
      ['Pick a recovery site', 'Healing is fastest in one of your cities, followed by your territory, then the field. A badly wounded defender can recover sooner if you rotate it back to the city.'],
    ],
    related: ['mechanics/combat', 'mechanics/movement'],
  },
  {
    id: 'transport', name: 'Ships and transport', illustration: ['techs', 'navigation'],
    introduction: 'Build a ship in a city beside Coast or Ocean. Galleys, Caravels and Troopships carry land units to other continents. Warships such as the Cruiser carry none.',
    sections: [
      ['Cross deep ocean', 'Build a coastal Galley after Alphabet. Learn both Alphabet and Writing, then research the Ancient discovery Celestial Navigation to carry two land units across open ocean in that same Galley. Navigation later unlocks the faster Caravel with room for three, and Steam Power the Troopship with room for four (refitted to the Assault Transport with Combustion). England pays half the base science cost even when Navigation is its first Medieval discovery.'],
      ['Load a transport', 'Bring a transport alongside a friendly land unit with movement left. Open Cargo on the ship and choose Load, or select the land unit and choose Board. Move the ship to carry everyone aboard.'],
      ['Cross shallow water independently', 'After Navigation, use Move to send any land unit onto Coast. Crossing the shoreline in either direction ends its movement for the turn. The unit travels in a small boat and can defend itself. Land before attacking or founding a city. Plan a route across several turns as usual.'],
      ['Land the passengers', 'Select a passenger and choose Land at the coordinates of an offered shore tile. Each passenger disembarks separately and spends its movement for the turn.'],
    ],
    related: ['units/galley', 'units/caravel', 'techs/alphabet', 'techs/celestial_navigation', 'techs/navigation', 'terrain/coast', 'terrain/ocean'],
  },
  {
    id: 'growth', name: 'Founding and growing cities', illustration: ['actions', 'found_city'],
    introduction: 'Choose a site for its nearby tiles. Citizens work those tiles for food, production and trade as the settlement grows.',
    sections: [
      ['Found a city', 'Move a settler onto land outside foreign borders, at least three steps from every city, counting diagonals. Choose Found City. The settler becomes the settlement. Your first city is your capital. Training a replacement requires a city of at least two people and takes one population when completed.'],
      ['Suggested city sites', 'While a settler is selected, up to three pennants mark good city sites within reach. Hover one to read why: how many plots can feed a citizen, a river or coast, a luxury or strategic resource you do not have yet, land shared with nearby cities and anything still unexplored. They are suggestions from what you have scouted, the same reckoning the computer courts use; you can found a city on any legal tile. Turn them off under Settings → Map.'],
      ['Open a city', 'With a unit selected, click the buildings or name ribbon of a reachable friendly city to move there. For a longer march, choose Move first. To manage a city, clear the unit selection and click its buildings or ribbon. Click the Garrison label to select or cycle through troops stationed there.'],
      ['Feed the population', `The city center provides yields automatically. Each citizen consumes two food per turn. A surplus fills the growth meter. A shortfall drains it, and a city whose store stays empty for ${BALANCE.economy.starvationGraceTurns} turns of deficit loses a citizen. Set Focus to Food when growth stalls, or Production when a build matters more.`],
      ['Compare plots', 'Select the sprout in the map controls or press Y to show tile yields. Read each group separately. Each grain is one food, each hammer one production, and each coin one trade. For four or more of a kind, the number beside the symbol gives the total.'],
      ['Improve a tile', 'Each population gain earns one tile improvement. Open Improvements in the city, preview a numbered plot, then choose Build. Start beside the city or an improved tile. You can also develop a revealed luxury or strategic deposit anywhere in the city’s territory outside the city center. A Farm on connected Spices supplies a second copy for trade. Working the Farm also gives the city extra food. Unspent choices stay with the city.'],
      ['Reshape a hill or mountain', 'After Industrialization, open Improvements and choose Survey earthworks. Select a numbered plot to compare the terrain, yields and gold price before funding it. Grading removes the existing improvement. Its road, river and resource remain. Growth improvements and paid earthworks use separate budgets.'],
      ['Check happiness', 'Pin a plot in the Citizens ledger to reserve a worker there. The governor fills improved plots first and uses your focus to rank assignments. The happiness cap limits how many can work alongside the city center. Connect a new type of luxury or add a building that raises happiness to put more citizens to work.'],
    ],
    related: ['units/settler', 'buildings/granary', 'mechanics/production', 'mechanics/roads', 'unlocks/earthworks'],
  },
  {
    id: 'production', name: 'Production and rush-buying', illustration: ['actions', 'rush_buy'],
    introduction: 'Open a city and add units, buildings or wonders to its queue. The city works on the first order and starts the next one after completion.',
    sections: [
      ['Consult the council', 'Select the small advisor portraits beside a project to read each recommendation. Queue adds the project to the city’s orders. Reading advice leaves your queue unchanged.'],
      ['Plan the queue', 'Add repeat units or a single copy of each building. Use the arrows to reorder projects or remove an order. Ordinary production stays with the city when priorities change. An order that can never be built (a wonder another civilization finished first, a building whose requirement is gone) leaves the queue with a notice, and its production carries into the next order. Moving the World Bank into or out of first place restarts its timed construction.'],
      ['Check the requirements', 'Research opens new choices. Some units also require a strategic resource, and ships require a city beside coast. If a required resource is lost or occupied by an enemy during training, the order waits and keeps saving production, up to its cost, until supply returns. A Settler waits the same way for its city to reach two citizens, and a ship for a clear launch tile.'],
      ['Obsolete units', 'Once a city can train a unit’s direct upgrade (with both the technology and any required strategic resource), the older base unit is automatically hidden to keep the build list uncluttered. If you lose access to that resource, the earlier unit reappears so your cities can always recruit defenders. A queued unit that becomes obsolete is trained as its replacement.'],
      ['Buy a unit', 'In the build catalogue, choose Buy beside a unit to recruit it immediately for the gold shown. The city keeps its queue and all work invested in it. Ships launch into adjacent water. Buying a Settler uses one population.'],
      ['Finish the current order', 'Rush-Buy finishes an ordinary unit or building immediately. The price follows the production still needed, with an extra charge for starting from zero. Let the city do a turn of work first if the purchase can wait. Wonders must be built over time.'],
    ],
    related: ['mechanics/roads', 'mechanics/research', 'buildings/library', 'mechanics/victory'],
  },
  {
    id: 'treasury', name: 'Gold', illustration: ['icons', 'gold'],
    introduction: 'Gold goes into your treasury. The campaign header shows your balance and net income per turn.',
    sections: [
      ['Read your income', 'Compare the gold already in the treasury with the change per turn shown in parentheses. City trade adds gold while building maintenance reduces your income. If upkeep would empty the treasury, the most expensive building is sold off at the end of the turn, so keep income above zero. A one-time payment for a trade, upgrade or earthwork comes directly from the treasury. A caravan pays when it returns home.'],
      ['Expedition gold', 'Gold from a barbarian camp, village or ancient ruins is added immediately. Your event history records the amount.'],
      ['Spend gold', 'Use the treasury to rush eligible city production or pay for a resource in Diplomacy. After Industrialization, open a city’s Improvements and select Survey earthworks to reshape a mountain or hill in its territory.'],
    ],
    related: ['mechanics/production', 'mechanics/diplomacy', 'sites/camp', 'sites/village', 'sites/ruins'],
  },
  {
    id: 'roads', name: 'Resources, roads and railroads', illustration: ['codex', 'cat_terrain'],
    introduction: 'A worked resource tile can improve city yields. Strategic resources and luxuries also supply your empire when connected.',
    sections: [
      ['Send a caravan', 'Research Currency, then open Trade in a city to outfit a caravan through its production queue. Your empire supports one caravan plus another per six citizens. Choose a city within twelve surveyed land steps. Foreign destinations require contact and peace.'],
      ['Collect the return', `A caravan lays permanent road links one step per turn. On its return, a domestic trip brings home ${caravanReturns(0, false).food} food plus ${CARAVANS.domesticFoodPerTile} per tile of one-way distance; a foreign trip brings home ${caravanReturns(0, true).gold} gold plus ${CARAVANS.foreignGoldPerTile} per tile and pays the host ${caravanReturns(0, true).hostGold} plus ${CARAVANS.hostGoldPerTile} per tile. The route repeats. Recall, war or a hostile encounter ends the assignment without paying for the unfinished journey.`],
      ['Secure a supply', 'Claim a luxury or strategic deposit and discover its reveal technology if required. A deposit accessible from a friendly city without crossing foreign territory supplies one copy. Build its matching improvement for a second copy. Both are available even when the tile is unworked. Trade one away and keep the other for your cities or units.'],
      ['How many you need', 'Bonus resources (' + RESOURCE_LIST.filter(r => r.category === 'bonus').map(r => r.name).join(', ') + ') add food, production or trade to the tile that holds them, for the city working it; they cannot be traded. Luxuries: one copy of each kind is enough. Each different luxury raises the happiness cap of every city by 1, so one more citizen in each city can work a plot; a second copy of the same luxury adds nothing at home. Strategic resources: one connected copy lets every city train as many of the units that need it as it likes, and without one those units cannot be trained. Copies beyond the first are spares to trade. The resource list at the foot of the City overview shows what you have, your spares, and what is missing.'],
      ['Trade resources', `A supply agreement lasts ${TRADE_DURATION} turns. Sell a spare copy to a court that lacks it for gold or goods; while the agreement runs it improves relations with that court and lets you propose an alliance. A resource given as a gift earns goodwill for ${TRADE_DURATION} turns. Buying a luxury you lack raises every city’s happiness cap at once. Keep one copy of each strategic resource: exporting your last stops your own cities from training the units that need it.`],
      ['Find resources on the map', 'Discovered deposits have icons on surveyed tiles. A gold spark marks a luxury or strategic resource you do not have yet. Hover over an icon to read what it does and how many you have, or inspect the tile for supply details. Choose Resources above the minimap or press Q to hide or show the icons.'],
      ['Commission a railway', 'Research Railroads and connect or import Coal. Open Trade in the origin city. Send a caravan and let it finish paving the route, then choose Commission railway for that destination. The estimate counts only tiles still needing track. Crews start at home and lay one tile each turn for 8 gold, including the city centers. For example, five unbuilt tiles take five working turns and 40 gold.'],
      ['Pay for construction', 'The sponsoring civilization pays for the entire route, including neutral land and the territory of a peaceful trade partner. Work pauses if Coal or gold runs short and resumes when both return. Recalling the caravan or losing the route ends its commission. Track already laid stays on the map and can be shared by other routes.'],
      ['Use rail freight', 'Once the whole route is connected, a caravan supplied with Coal travels up to four tiles per turn and stops at the far city before returning with its usual cargo. If Coal runs out it continues as a wagon. Troops can still use the finished track.'],
      ['Travel the route', 'Troops travel two road tiles or six connected rail tiles per movement point. A one-move unit can cover six steps between cities in one turn on track or three turns by road. Select Move to preview the route. Entering the line from an ordinary road costs the usual road movement.'],
    ],
    related: ['buildings/caravan', 'techs/currency', 'resources/iron', 'resources/coal', 'techs/railroads', 'mechanics/borders', 'mechanics/diplomacy'],
  },
  {
    id: 'research', name: 'Research and eras', illustration: ['icons', 'science'],
    introduction: 'Open Research in the header to see your current discovery, its progress and the discoveries you can choose. Switching keeps your accumulated science. Choose View full tech tree to explore prerequisites, future discoveries and governments.',
    sections: [
      ['Plan a discovery', 'Select the small advisor portraits in the corner of an available technology to read why the council recommends it. Follow the lines back from a locked technology to find its prerequisites. Open its Codex entry to see what it unlocks. Population contributes science every turn, and buildings such as the Library increase output.'],
      ['Read a locked card', 'The tree shows future discoveries from the start. A locked card lets you read ahead. Start research appears on discoveries you can pursue now. For example, an early Galley can sail along the coast. Alphabet and Writing open Celestial Navigation, which teaches its crew to cross deep ocean.'],
      ['Era dispatch', 'When a discovery takes you into a new era, read your civilization’s new bonus and review the units eligible for an upgrade. Each row shows its gold cost and any missing requirements. You can return later through Unit upgrades on the map.'],
      ['Earn a research insight', `Look for an action on a research card. Building a Temple, for example, reduces the cost of Code of Laws. You can earn the discount before its prerequisites are complete. Each discovery accepts one insight, including insights from expeditions. Discoveries also cost less when civilizations you have met already know them. Each surviving rival that knows the discovery reduces the base cost by ${BALANCE.research.diffusionPercent}%, up to ${BALANCE.research.diffusionPercent * BALANCE.research.diffusionRivals}%.`],
      ['Finish and choose again', 'When the science total reaches the cost, you gain the technology. Surplus science carries forward, and science earned while no discovery is chosen is saved for the next one. Choose another discovery to keep research going. Your first discovery in a later era advances your civilization. To enter Modern, pursue Electricity through Economics and Engineering, or Combustion through Steam Power and Rifling.'],
      ['Choose a government', 'Start under local rule. Research Code of Laws (Ancient), Monarchy (Medieval), Democracy (Industrial) and Radio (Modern) to unlock new governments: three in Ancient, then four in each later era, one suited to each victory path. Your first government lasts through the start of Medieval. Construction and University unlock research into Monarchy. In Modern, Democracy and Mass Production unlock research into Radio. A council appears when you finish the civic. Compare the gain and cost per city each turn, or choose Decide later and return through Government in the Technology Tree. Adopt one at a time. You can keep or return to an earlier form.'],
    ],
    related: ['unlocks/republic', 'techs/monarchy', 'techs/democracy', 'buildings/library', 'techs/navigation', 'mechanics/production', 'mechanics/victory'],
  },
  {
    id: 'borders', name: 'Culture, borders and loyalty', illustration: ['icons', 'culture'],
    introduction: 'Cities accumulate culture. As a city’s influence grows, its borders can reach more land and bring new tiles into use.',
    sections: [
      ['Influence a contested tile', 'Nearby cities compete through cultural pressure. Distance weakens a claim. Build a Temple in a border city to increase its culture output and strengthen its claim over time.'],
      ['Attract Great People', `Culture from all of your cities fills an empire-wide Great Person pool (starting at 240 empire culture, or 180 for Greece, and increasing by ${BALANCE.culture.greatPersonStep} after each Great Person). Whenever the pool fills, a Great Person emerges automatically and awards +1 cultural milestone toward Cultural victory — there is no unit to find or move on the map. Check your City Survey or the Cultural path in Victory to see your current progress toward the next Great Person. Temples and the Festival of Arts speed up culture growth.`],
      ['Keep a city loyal', `Select the loyalty score in a city header to see its border survey. The letters identify which settlement claims each adjoining tile. A non-capital city can lose loyalty when a rival controls at least three adjoining tiles and its nearby cities (within ${BALANCE.loyalty.pressureRadius} tiles) radiate more culture than yours do; distant heartlands do not reach. Allies and declared friends exert no pressure. Conquered cities begin at 50 loyalty. Station combat units in the city or build a Courthouse to counter the pressure; secure cities recover +4 loyalty per turn. At zero loyalty the city flips to the rival and its old garrison marches out. If your capital falls, the palace moves to your largest city.`],
    ],
    related: ['buildings/temple', 'buildings/courthouse', 'mechanics/roads', 'mechanics/victory'],
  },
  {
    id: 'diplomacy', name: 'Diplomacy and trade', illustration: ['icons', 'diplomacy'],
    introduction: 'Discover another civilization’s territory, city or unit to establish contact. When a proposal arrives, open the inbox on the map to read it and respond. Choose a leader in Diplomacy. Their Court record shows agreements in effect, when timed agreements end, and dated exchanges including gifts and payments.',
    sections: [
      ['Make an offer', 'At peace, put gold and connected resources on either side of the negotiating table. Gold is paid immediately. Each selected resource supplies one copy for up to 15 turns and ends early if its source is lost. A court values its last copy and resources it lacks. Distrust can raise its asking price. Use counteroffer to review revised terms, then propose the deal to sign.'],
      ['Give a gift', 'Leave the other side empty to give a gift. A resource, at least 5 gold, or charts of at least 24 new tiles improves the recipient’s opinion by 2 for 15 turns. Further gifts refresh the duration.'],
      ['Espionage', 'After Writing, choose Espionage at a foreign court and select a known city. Divert several turns of that city’s gold income (savings in the treasury are safe), gain science toward your current research if they already know the discovery, or delay a unit or ordinary building. Check the fee, odds and effect before giving the order. A Courthouse helps catch spies. Each attempt puts the city on alert for four turns. Friends and allies are protected.'],
      ['War and peace', `Declare war in Diplomacy, or attack from the map. A war you declare causes war weariness at once (−1 happiness cap in every city, up to −2); a war declared on you only wears on your people after ${BALANCE.warWeariness.defenderGraceTurns} turns. Allies are defensive pacts: declaring war on a court brings its allies into the war against you, and turning on your own ally is remembered as betrayal. Formal war declarations and city captures also draw a −2 warmonger opinion penalty for 15 turns from met third-party courts not fighting the victim, and surprise attacks draw even stronger penalties. Enemy units standing on your strategic resource tiles blockade their supply. A court weighs every peace offer: who has won the battles and cities so far, how the armies compare, how long the war has run and whether its own cities are threatened. A court that is winning names a price in gold; one that has just gone to war will not talk for ${BALANCE.peace.minimumWarTurns} turns unless it is losing badly. Signed peace includes a 10-turn truce.`],
      ['Tribute', `A much stronger neighbour may demand gold. Paying keeps the peace for now and earns their goodwill; refusing is remembered for ${BALANCE.memory.tributeTurns} turns and makes war more likely. You can demand tribute too, once every ${BALANCE.tribute.cooldownTurns} turns, from a court whose army is at least ${BALANCE.tribute.powerRatio}× weaker than yours and your allies'.`],
      ['Charts and merchants', 'Survey charts permanently reveal terrain explored by the seller. Each court quotes a price based on how many tiles are new to the buyer. Troop movements remain private. When one side has spare goods the other lacks, Review offer drafts a sale or exchange. You can edit it before signing.'],
      ['Delegations and public opinion', `A delegation costs 10 gold and earns +2 opinion at the receiving court until war. With favorable relations (+1), declare friendship for 15 turns. Both sides gain +3 opinion and pledge peace. A surprise attack breaks that pledge. Denouncing a court gives −4 opinion for 15 turns and blocks new delegations, friendships and alliances. Courts also remember a war you declared on them (fading over ${BALANCE.memory.declaredWarTurns} turns), every city they founded that you now hold (−${BALANCE.memory.capturedCityPenalty} each, up to −${BALANCE.memory.capturedCityCap}), tribute paid or refused, a defensive pact honored, and betrayal of a pact (−${BALANCE.memory.betrayalPenalty}). Open Relationship to see each active modifier.`],
      ['Treaties and city maps', 'A signed peace treaty, friendship, alliance or resource supply agreement lets each side see all of the other’s city centers, including new settlements. Open Treaty map and choose a city to locate it. City locations stay charted after the agreement ends. An alliance requires friendship or an active supply agreement, and no court will sign one with a civilization that is close to winning. Allies are defensive pacts: if either is attacked, the other joins the war. Either side can dissolve the alliance in Diplomacy; a computer court drops one when its opinion turns negative or when its ally pulls ahead toward victory. War recalls delegations and ends supplies and shared city sight immediately.'],
    ],
    related: ['mechanics/roads', 'mechanics/combat', 'mechanics/movement'],
  },
  {
    id: 'victory', name: 'Winning the game', illustration: ['icons', 'victory'],
    introduction: 'Win the campaign by completing any one of the four victory paths before a rival does. Open Victory during a campaign to compare civilizations and check what your chosen path still requires.',
    sections: [
      ['City programs', `In Victory, select a peaceful path to review its program in a city. The Scholars’ Symposium at a Library advances research, a Trade Fair at a Market earns gold, and a Festival of Arts at a Temple grows culture and helps attract Great People. Each takes a production slot and can be repeated after a rest: ${['symposium', 'trade_fair', 'arts_festival'].map(id => BUILDINGS_BY_ID[id]!.name + ' ' + BUILDINGS_BY_ID[id]!.program!.cooldownTurns + ' turns').join(', ')}.`],
      ['Following a path', 'Each path lists its final win requirements and optional milestones along the way. Select Pin to map on any path to keep a compact live checklist of its requirements visible on the map while you play. Click a pinned card to reopen its page.'],
      ['Read the final report', 'Result explains which conditions the winner met. Compare civilizations shows how each empire finished. Open Campaign record to follow their progress across the turns recorded in the campaign.'],
      ['Domination', 'Control the original capitals on the map, including captured capitals: all but one in a game of five or more civilizations, every one in a smaller game. Ordinary towns do not block victory. Victory is checked at the end of your turn. Rivals still seeking their first city can keep the campaign alive. If you survive a solo campaign and capitals remain to conquer after another victory condition is met, choose Continue conquest in the final report.'],
      ['Spaceflight', `Research Flight, then Rocketry to build the Apollo Program. Once Apollo is complete, your cities can build Fuel and Propulsion while you research Computers through Mass Production. Computers unlocks Habitat. Rocketry and Computers together open Space Flight and the final module, Life Support. With all four built, choose Launch spaceship in Victory. Hold your original capital for the ${ARRIVAL_TURNS}-turn journey. If a rival captures it during flight, you must recover it and rebuild the modules to launch again.`],
      ['Economic victory', `Reach a net worth of ${ECONOMIC_TARGET.toLocaleString('en-US')} gold, then build the World Bank in your capital. Net worth is your treasury plus ${BALANCE.economy.investmentPercent}% of the gold you have invested in rushed buildings, earthworks and railways (up to ${Math.floor(ECONOMIC_TARGET * BALANCE.economy.investmentCapPercent / 100).toLocaleString('en-US')} gold), so growing your economy does not set the goal back in full. Hold that net worth through the World Bank’s ${BUILDINGS_BY_ID.world_bank!.cost} turns of construction; dipping below it pauses the project. Rival courts can read your treasury only through a delegation at your court or an alliance.`],
      ['Cultural victory', `Earn ${CULTURAL_TARGET} milestones and hold the United Nations wonder. Completing wonders, earning Great People through culture, cultural achievements and gaining cities through loyalty flips all contribute milestones. Rival courts can count your milestones only through a delegation at your court or an alliance.`],
      ['Cultural achievements', `Each achievement grants ${BALANCE.culture.achievementMilestones} cultural milestone${BALANCE.culture.achievementMilestones === 1 ? '' : 's'}${BALANCE.culture.firstAchievementBonus ? `, and the first civilization in the world to complete it earns ${BALANCE.culture.firstAchievementBonus} more` : ''}: ${BALANCE.culture.achievements.map(achievementText).join('; ')}. The Cultural path in Victory shows your progress on each.`],
      ['Governments and victory paths', `From the Medieval era on, each tier of governments includes one suited to each victory path. Its perk lasts while it is in power. ${GOVERNMENTS.filter(g => g.era === 2 && g.perk).map(g => g.name + ': ' + perkSummary(g.perk!, g.yieldType)).join(' ')} The Victory screen names the government that would speed the path on view. Rivals you have met announce governments that reveal their plans.`],
      ['Reforms and tradition', `Changing government starts a ${BALANCE.governments.reformTurns}-turn reform period. Until it ends you can only adopt a government from a newer tier. A government that stays in power for ${BALANCE.governments.traditionTurns} turns earns its tradition: +${BALANCE.governments.traditionBonus} to its bonus yield in every city. Science and cultural governments also add to their yield in cities of ${BALANCE.governments.tallPopulation} or more people.`],
    ],
    related: ['buildings/apollo_program', 'techs/space_flight', 'buildings/world_bank', 'buildings/united_nations'],
  },
  {
    id: 'scenarios', name: 'Playing a scenario', illustration: ['codex', 'cat_terrain'],
    introduction: 'Choose Scenarios on the title screen for a short campaign with a prepared map, forces and a specific assignment. Read How to win and First orders in the atlas. During play, select the objective tracker to see what remains. The game checks your scenario objectives at the end of your turn. Finishing by the distinction turn earns a mark in the atlas. You can still win after that turn.',
    sections: SCENARIOS.map(s => [s.name, s.goals.map(g => g.label + '.').join(' ') + ' ' + s.hint]),
    related: ['mechanics/growth', 'mechanics/transport', 'mechanics/combat', 'mechanics/victory'],
  },
  {
    id: 'shared', name: 'Multiplayer and hot seat', illustration: ['icons', 'diplomacy'],
    introduction: 'Choose Multiplayer on the title screen. Two to six people can lead civilizations. AI leads the remaining nations. Players give orders in turn.',
    sections: [
      ['Share one device', 'Choose Hot seat, assign each player a civilization, then start. End Turn hands the game to the next player. Pass the device at the handoff before revealing their map.'],
      ['Play in a private room', 'In the hosted game, create a room and share its six-character code. Friends choose Join a room and claim a civilization. The host can start once at least two players are seated.'],
      ['Resume your seat', 'Return to Multiplayer in the same browser to reopen your table. Unfinished orders stay in that browser. End Turn submits the turn to the room. A hosted room lasts 30 days after its last handoff.'],
    ],
    related: ['mechanics/turns', 'mechanics/diplomacy', 'mechanics/victory'],
  },
];
