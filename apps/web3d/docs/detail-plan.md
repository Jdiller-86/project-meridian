# Meridian 3D: detail plan for the world and every unit

2026-12-12 · Living copy (editable, with the roadmap drawing): https://claude.ai/artifact/8eopBG8RGTUZYMUBtpcVzP

## Goal and the standard

Every unit and every piece of the world gets the treatment the warrior got on 2026-12-12: a faithful 3D adaptation of its 2D painting, with its silhouette, its colours, its charm and every visible detail modelled. The plan has 10 phases. Each one ends with a side-by-side review, and nothing moves on until Jake approves it.

The approved warrior sets the bar each asset is measured against:

- **Read from the painting, not invented.** Proportions, palette and kit come from the sprite's idle, move and attack frames in all four directions. The 2D game does not tint units by owner, so neither does 3D: ownership shows on the plates and ground rings.
- **Real geometry for every feature the painting shows.** That means hair as locks, fur as tufts, cord as plaited strands, lacing as crossing straps, fingers around the grip, stone chips lashed into the club, and a shield built from coiled rolls.
- **Sharp textures.** A 1024 px painted albedo plus a normal map. Every big part gets its own UV island, and tiny parts share material swatches.
- **Alive.** A breathing idle with a look around, plus a walk; attack and the other sprite actions come later.
- **About 32k triangles at close zoom**, with lighter versions at the zoom levels where detail can't be seen.

## Inventory

The 2D game draws 24 units and about 50 world assets (paths under apps/web/public/assets).

| Group | Assets | Count | Source art |
| --- | --- | --- | --- |
| Foot units | warrior (done), settler, scout, archer, crossbowman, swordsman, pikeman, musketman, rifleman, infantry | 10 | units/<id>/frames: idle, move and attack in 4 directions, 256 px |
| Mounted units | horseman, knight, cavalry | 3 | same |
| Siege and vehicles | catapult, cannon, gatling gun, artillery, tank | 5 | same |
| Air | aircraft | 1 | same |
| Ships | galley, caravel, frigate, cruiser, troopship | 5 | same |
| Terrain | grassland, plains, desert, tundra, snow, coast, ocean, plus rivers and roads | ~9 | terrain_connected/ground, roads, relief, materials.webp |
| Features | forest, hills, mountains | 3 | terrain_connected/features, relief |
| Resources | horses, cattle, sheep, wheat, fish, wine, spices, silk, dye, ivory, iron, coal, saltpeter, stone, gold ore, gems, oil | 17 | landmarks/frames (192 px), terrain_connected/sites |
| Improvements | farm, mine, woodcutters, pasture, fishery, trading post, plus tundra pasture, offshore oil and trading barge | 9 | improvements/*.webp, sites atlas |
| Sites | ancient ruins, ruined arch, fallen columns, barbarian camp, tribal village | 5 | landmarks/frames, sites atlas |
| Cities | ancient city plus four era looks | 5 | cities/frames/city_era_1-4 (404x255), cities/ancient_city |

## Per-asset approach

Every asset follows the same loop. Read its painting in every frame, list each visible detail, build that detail as geometry, sample the colours from the art, then compare a render with the painting from the same angle.

- **Foot units (9 to go):** one shared figure (body sized to the painting, fingers, toes) plus reusable parts: hair styles, garments, footwear, headgear and gear, each down to seams, buckles, laces and folds. Weapons modelled part by part (bow string and grip wrap; crossbow stock, lath and trigger; musket lock, ramrod and sling; rifle bolt and bayonet; pike socket and langets).
- **Mounted units (3):** a sculpted horse with mane and tail as locks and modelled tack (barding for the knight), its own four-legged rig, rider rigged to the saddle; coat colours and markings from each sprite.
- **Siege, vehicles, air (6):** hard-surface models built part by part with their painted crews; wear painted into the texture.
- **Ships (5):** hull planked strake by strake, deck furniture, rigging and ratlines as real lines, moving sails, oars, funnels and smoke; foam and wake from the water shader.
- **Terrain:** one connected heightfield; biome textures taken from the 2D ground tiles plus detail normals; instanced scatter (grass tufts, flowers, pebbles, sand ripples, drifts, reeds); rivers with banks and flow; surf lines and wet sand; roads with ruts and era paving matched to the 2D road frames.
- **Features:** a tree per species in the 2D forest art (trunk, branches, leaf clusters, wind sway, ground cover); hills with outcrops and paths; mountains with strata, scree and snow caps following the relief art.
- **Resources, improvements, sites (31):** small dioramas from each painting, with moving parts where the art suggests them (animals, wheat in wind, windmill, water wheel, smoke, crane, campfire).
- **Cities (4 eras plus the ancient city):** a modular building set per era drawn from the city paintings, a growth rule by population, built buildings placed as their own models, people and carts in the streets; banner and seal UI unchanged.

## Pipeline and tooling

1. **Reference sheet:** cut each asset's frames into a sheet and sample its palette into material colours.
2. **Build in Blender** (bpy 5.3): a shared kit library (anatomy, garments, hair, fur, lacing, fists, horse, timber, planking, rope, rigging) plus a short spec file per asset.
3. **Faithfulness check:** orthographic renders from the sprite's four directions overlaid on the painting with a silhouette-overlap score.
4. **Texture bake:** 1024 px albedo with AO plus normal map; big parts on their own islands, tiny parts on shared swatches; curvature edge wear and a soft watercolour bleed; unwrap via xatlas.
5. **Rig and animate** in the same script.
6. **Optimise with glTF-Transform:** meshopt, WebP, two simplified detail levels, an impostor sheet (warrior estimated 7 MB to 1.5-2 MB).
7. **Review renders made automatically:** sprite-vs-model sheet, in-game close-up and normal-zoom shots, idle and walk GIFs.

Runtime: ink lines that scale with distance (very thin parts read too dark up close at the moment), detail-level switching, lower animation rate for far units, instancing for scatter, trees, crowds and buildings, loading per era.

## Budgets and performance

Target: 60 fps at default zoom on an Intel Iris Xe-class laptop with 80 units on screen; 30 fps at strategic zoom with 300.

| Asset class | Close (triangles) | Normal zoom | Far | Textures | Download, compressed |
| --- | --- | --- | --- | --- | --- |
| Foot unit | 32k | 8k | 2k, then impostor | 1024 albedo + normal | ~1.5-2 MB |
| Mounted unit | 45k | 12k | 3k, then impostor | 1024 + 1024 (horse) | ~2.5 MB |
| Siege or vehicle | 30k | 8k | 2k | 1024 | ~1.5 MB |
| Ship | 50k | 12k | 3k | 2048 | ~3 MB |
| Tree (per species) | 6k | 1.5k | billboard | 512 shared atlas | ~0.3 MB |
| Resource or improvement | 15k | 4k | 1k | 512-1024 | ~0.8 MB |
| City building (modular) | 3-8k | 1-2k | merged block | shared 2048 atlas per era | ~4 MB per era |
| Terrain | heightfield + instanced scatter | scatter fades out | ground only | 2048 biome atlas + detail normals | ~6 MB |

Frame budget at default zoom: about 3 million triangles and under 400 draw calls. Full download about 90-110 MB once built, loaded by era (a new game fetches about 25 MB). The cloud sandbox has no GPU, so an in-game performance panel (fps, triangles, draw calls) will give real numbers on Jake's machine at each checkpoint.

## Animation

| Asset | Clips |
| --- | --- |
| Foot units | idle (breathing, weight shift, look around, a per-unit fidget), walk, attack, hit, death, fortify; settler: found city |
| Mounted units | horse: idle (tail swish, head toss, stamping), walk, gallop, rear for attack; rider rides along and swings in the attack |
| Siege and vehicles | crew idle and loading, firing with recoil and smoke, turning wheels and tracks, turret traverse |
| Ships | rocking (shader), sails and pennants moving, galley oars, funnel smoke |
| World | trees and wheat in the wind, grazing animals, windmills and water wheels, smoke, flowing rivers and surf, townsfolk |

Attack keys match the sprite's attack frames. Idle loops vary start time and speed per unit; clips blend; far units update less often.

## Review checkpoints with Jake

Nothing moves to the next batch until Jake approves the current one. Each checkpoint is one message with the side-by-side sheet (front and back), an in-game close-up and normal-zoom shot, idle and walk GIFs, the numbers (triangles, size, fps from the panel), and a refreshed playable prototype. Batches are 3-5 assets; the first of each new kind (first horse, ship, tree, city era) gets its own checkpoint.

## Phases and order

| Phase | Scope | Gate |
| --- | --- | --- |
| 0 · Foundations | Kit library, glTF compression, 3 detail levels, ink tuning, fps panel | Warrior at ~2 MB |
| 1 · Ancient foot units | Settler, scout, archer, swordsman | Sheet approved |
| 2 · Terrain and features | Biome textures, scatter, trees, hills, mountains, rivers, coasts, roads | First biome approved |
| 3 · Later foot units | Pikeman, crossbowman, musketman, rifleman, infantry | Sheet approved |
| 4 · Horse and mounted units | Four-legged rig and tack; horseman, knight, cavalry | First horse approved |
| 5 · Resources, improvements, sites | 31 dioramas; grazing animals reuse the horse rig | Each batch approved |
| 6 · Cities | Ancient city, era kits 1-4, growth rule, street life | Era 1 approved |
| 7 · Siege, vehicles, air | Catapult, cannon, gatling gun, artillery, tank, aircraft | Sheet approved |
| 8 · Ships | Galley, caravel, frigate, cruiser, troopship | First ship approved |
| 9 · Polish and performance | Frame-rate pass on Jake's machine, loading by era, final republish | Targets met |

Phase 0 changes no art: it moves the warrior's one-off code into the shared kit and puts compression, detail levels and the performance panel in place.

## Risks and open questions

| Risk | Mitigation |
| --- | --- |
| Frame rate on modest laptops with dozens of 32k units | Three detail levels, impostors, instancing, fps panel at every checkpoint |
| Download size (~100 MB in total) | meshopt and WebP, loading by era |
| Sprites are only 256 px, so small details are guesses | Read all 12 frames per unit; flag guesses in the review sheet |
| The art gate (check_art.py) is written for 2D images | Run it on review sheets and in-game shots; add 3D checks (silhouette overlap, texel density, no stretched UVs) |
| Artifact host refuses .glb and paths starting with "_" | glTF JSON with WebP textures beside it; test in phase 0 |

Open questions for Jake:

- Team colour: keep the sprite colours exactly (current plan), or add a small team-colour accent?
- Is a full download of about 100 MB, loaded era by era, acceptable?
- Which machine should set the frame-rate target (plan assumes Iris Xe class)?
- Should the other units built earlier today stay until their faithful versions replace them?
