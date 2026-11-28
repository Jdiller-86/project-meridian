# Project Meridian

A four-era isometric strategy game. Download the package for your computer from the [latest release](https://github.com/Jdiller-86/project-meridian/releases/latest). Choose **x64** for Intel or AMD computers and **arm64** for ARM computers.

| Platform | How to play |
| --- | --- |
| Windows | Open the downloaded `.exe`. |
| Fedora | Open the `.rpm` in Software, install it, then launch **Project Meridian** from Applications. |
| Other desktop Linux | Extract the `.tar.gz` and open the `project-meridian` executable. |

The desktop game opens fullscreen in its own window. The game and soundtrack are bundled and run offline. Windows uses installed Edge or Chrome. Linux uses installed Chromium, Chrome or Edge. Press **Alt+F4** to close the window. Desktop saves and preferences persist in the game’s own local profile. Saves from earlier browser-based releases remain in the browser profile where you played them.

*Empires Beyond the Horizon* plays on the title screen. Each new campaign opens with the chosen civilization’s motif. During play, four era recordings share a shuffled rotation with that civilization’s ambient theme. Pieces sometimes play twice, followed by two to three minutes of quiet. The music volume and mute controls apply to the entire score.

## Development documents

- `docs/01-GDD.md` — Game Design Document (core loops, square-grid rules, Civ Rev 2 stacking, 36-tech tree, civs, units, victories, art/animation spec)
- `docs/02-SYSTEMS-MATH.md` — Deterministic balance formulas, combat math, cultural borders/loyalty, and AI utility weights
- `docs/03-ARCHITECTURE.md` — pnpm monorepo layout, TypeScript interfaces, isometric projection, PixiJS 8 pipeline, and Tauri 2.0 / Capacitor packaging
- `docs/04-IMPLEMENTATION-ROADMAP.md` — Coding-agent rules, phased milestones, and Phase 0 kickoff prompt for Google Antigravity / OpenAI Codex
- `docs/civ-4x-development-plan.html` — Visual overview blueprint (open in any browser)

## Run from source

Run `pnpm dev` and open the local URL. From the title screen, choose **New campaign**, continue your autosave, or open a manual save. The compass in the campaign header saves your progress and returns to the title. By default, each civilization starts with a settler and a warrior on neighboring tiles. Choose **Found City** to establish your capital. You can immediately train a **Scout** for 12 production. It has three movement points and sees one tile farther than a warrior. **Lone settler** gives you an unescorted start. **Established empire** starts each civilization with a capital, a settler, and three warriors.

After setup, choose **Play tutorial** for a guided campaign or **Skip tutorial** to play independently. The field guide follows your actual orders and resumes with your saved game. You can collapse it, skip a lesson, end it, or reopen it from in-game Settings.

Select an underlined name to open its Meridian Codex article. In a discovery report, you can also select the illustration or any reward. Close the Codex to return to the same report, then choose **Acknowledge** when you're ready. In the technology tree, select the name to read about a discovery or **Choose research** to begin it.

Occupy a barbarian camp to collect 25 gold. Visit a village or explore ancient ruins for a one-time gift of gold, science, or an insight into a particular technology or civic. An insight lowers that discovery’s science cost, even if you choose it later. The expedition report names the site and reward and is preserved in **Event history**. Villages appear on newly generated maps.

Choose Continents, Pangaea, Archipelago, or Frontier, a map size of 28, 36, or 44 tiles per side, and one to five opponents. The eight difficulty levels run from Settler to Deity. Prince gives both sides equal footing. Setup shows the exact treasury, city output, and unit strength bonuses for the selected level. Existing saves keep their original map and difficulty bonuses.

**Multiplayer** seats two to six people on a 36×36 Frontier map. Everyone starts with a capital on Prince. AI leads the remaining civilizations, and barbarians take their own turn. Choose **Hot seat** to share one device. Between turns, a covered handoff names the next player before their map opens.

On the hosted game, choose **Create a room** and share the six-character code. Friends select **Join a room** and choose different civilizations. The host starts once everyone has joined. Orders are drafted in the current browser. **End Turn** submits them to the server. Return through **Multiplayer → Your campaigns** using the same browser profile to reclaim your seat. Rooms expire after 30 days without a handoff. These are private games for friends; active clients simulate against the full board locally.

Drag the map with one finger or a mouse, or use WASD to pan. Scroll east or west to circle the world. The zoom-out limit adjusts to your window so each location appears only once. Pinch the map, scroll with two fingers on a trackpad, or turn the mouse wheel to zoom around the pointer. Tap or click a friendly unit to select it, then tap a highlighted destination to move or attack. Choose **Move** (or press **M**) to target a friendly stack or a more distant tile. On a shared tile, open the unit count to select a unit or move ready units of the same domain together. Choose a highlighted destination or press **Esc** to cancel the group order. Wounded units can **Rest** for 1 extra HP per turn. Rest spends the remaining movement and ends automatically at full health. Choose **Wake** to give orders sooner. With a mouse, hold the right button to preview an order and release to issue it. Press **Y** to toggle yields. Choose **Resources** above the minimap or press **Q** to show resource icons. The map remembers both switches independently.

Taking an established civilization’s last city eliminates it, disbands its forces, and removes it from Victory and Diplomacy. Before settlement, losing the founding settler also eliminates a civilization.

At the start of a turn, **Your orders** lists available research and cities waiting for production. Select the portraits on a technology card or beside a city project to read each advisor’s recommendation. Reading advice leaves the decision to you. **Back to map** defers the decision. **End Turn** lets you review outstanding orders or proceed with them open.

Open a friendly city to manage its production queue, workforce, and holdings. Add projects from the catalogue, move orders earlier or later, or rush the current unit or building with gold. Each population gain earns one tile improvement. Choose **Choose a tile improvement** in the turn orders, preview a plot on the city map, and confirm to build. The tile must be in the city’s territory and touch its center or another improved tile. Terrain and revealed resources determine the improvement. Unspent choices carry forward. In **Citizens**, pin a plot to assign a worker. The governor works improved plots first, then uses city focus. **Holdings** shows completed buildings and wonders, upkeep, connected resources, and the garrison.

Explore to make contact, then open **Diplomacy** and choose a court. Each leader’s audience shows your treaty status, their relationship breakdown, and current agreements. Review who pays and who supplies the resource before signing. An active trade agreement at peace unlocks an alliance. Resource deals exchange an agreed amount of gold up front for 15 turns of supply. Losing the source or declaring war ends the deal. A frontier city’s warning shows the time left at its current loyalty loss. If it flips, its local garrison changes allegiance with it.

Research **Currency**, open a city’s **Trade** tab, and outfit a caravan. The first caravan slot opens immediately, with another for every six citizens across the empire. Send it to a city within twelve explored land steps. It lays a permanent road as it travels. Each completed round trip brings food back from a domestic city or earns gold for both trading partners abroad. The ledger shows the return and travel time before you commit. Routes repeat until recalled or interrupted.

Run the headless checks from the repository root.

```sh
pnpm test
pnpm sim-bench --games 25 --turns 100
pnpm sim-bench --games 50 --turns 150
pnpm build
```

The benchmark runs six computer-controlled civilizations on consecutive seeds. It checks ownership, unit stacks, city garrisons, resource connections and turn order throughout play. It reports mean AI turn time and fails at 50 ms or above.


To build the desktop release packages, run `pnpm build` and then `packaging/desktop/build.sh 1.0.0 /tmp/meridian-release` on Linux with Go 1.23+ and rpmbuild installed.
