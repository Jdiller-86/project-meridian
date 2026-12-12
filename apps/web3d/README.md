# Meridian 3D (prototype)

An experiment: the same game, drawn in full 3D. It lives on its own branch and
in its own app folder, and is **not meant to merge into `main`**. The shipped
2D game in `apps/web` is untouched.

![Developed world, turn 71](docs/overview.jpg)
![London and Oxford up close](docs/hero.jpg)
![Turn 1: uncharted land is blank paper](docs/start.jpg)

## Run it

```sh
pnpm install
pnpm --filter @meridian/web3d dev     # http://localhost:5183
```

Pick **New game** or **Developed world** (the AI plays 70 turns first, so there
are towns, farms, mines and roads to look at). Click a unit, then click a tile
to move it; right-drag turns the camera; Enter ends the turn. Cities and
research follow the AI steward so the prototype can focus on the map.

URL switches for testing: `?turns=70` skips the menu and fast-forwards,
`&reveal` lifts the fog, `&focusCity=london&dist=8&el=36&az=30` frames a city,
`&seed=…&w=…&h=…&civ=…` change the map.

## How it is built

* **Same rules engine.** `@meridian/sim-core` and `@meridian/content` are used
  unchanged: map generation, AI, combat, pathfinding, fog, turns. Only the
  renderer is new, so balance work on `main` carries straight over.
* **Three.js + Vite**, matching the existing TypeScript/Vite stack and the web
  and desktop (Tauri) targets. PixiJS is 2D only; a game engine such as Godot
  would mean rewriting the simulation in another language.
* **Connected terrain** (`src/terrain.ts`): one continuous heightfield for the
  whole map, 8 vertices per tile. Tile heights are blended with a Gaussian so
  plains roll into hills and up into jagged, snow-capped ranges; rivers follow
  the simulation's river exits through tile centres and are carved as
  meandering channels; beaches flatten at the waterline. The square grid,
  coordinates and 8-way neighbours are the simulation's, as before.
* **Washes, not tiles** (`src/terrain.ts`, `tools/make_textures.py`): the
  ground shader looks up each point's terrain with a noisy offset, so terrain
  types meet along irregular, hand-drawn edges with a darker line of pooled
  pigment, like the 2D chart. Steep ground turns to rock, summits to bare paper.
* **Sketchbook shading** (`src/ink.ts`): every lit material keeps real light and
  shadows but lifts shadows into a warm umber wash, lets the ivory paper show
  through highlights and adds sepia cross-hatching where forms turn from the
  light. A post pass draws the pen line from depth and normal breaks, lets it
  wobble and lift like a nib, and lays the frame on paper grain.
* **Fog of war** is uncharted paper: unexplored land is flattened and left
  blank, so neither shading nor pen line gives away unseen mountains.
* **Models** (`blender/build_assets.py`): 48 low-poly models built headless in
  Blender 5.3 from Python: 7 units, 3 city sizes (village, town, walled capital
  with temple and tower), 6 improvements, 16 resources, ruins, tribal village,
  barbarian camp, 5 tree kinds, bushes, scrub, reeds, rocks. Figures keep the
  2D masters' rules: tall, lanky, faceless, with civ-coloured cloth. Materials
  carry DESIGN.md palette colours only; any material named `civ` is recoloured
  with the owner's colour in game.

Regenerate assets:

```sh
pip install bpy            # Blender as a Python module (5.3, Python 3.13)
python apps/web3d/blender/build_assets.py   # writes models-src/*.glb
python3 apps/web3d/tools/pack_models.py      # packs them into public/models.json
python3 apps/web3d/tools/make_textures.py
```

## Not done yet

* Stand-in models: catapult, cannon, gatling gun, artillery, tank and aircraft
  draw as a warrior; musketman, rifleman and infantry use the swordsman; later
  ships use the galley.
* The map does not wrap east–west in 3D yet (the simulation still wraps).
* No city screen, tech tree, diplomacy or combat animation; those stay in 2D.
* The DESIGN.md art gate (`check_art.py`) is written for 2D sprites and does
  not apply to these models; a 3D equivalent would be needed before shipping.
