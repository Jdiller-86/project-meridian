# Project Meridian — Ancient Era Starter Asset Pack

Generated with the Anchor-First `sprite-sheet` pipeline in the **Hand-Inked Painted Cartography** style.

## Directory Layout

- `public/assets/units/{warrior,archer,settler,horseman,galley}/`
  - `atlas.png` + `atlas.json` — PixiJS 8 / TexturePacker JSON atlas (12 normalized frames: 3 states × 4 isometric directions `ne`, `nw`, `sw`, `se`)
  - `frames/*.png` — Individual transparent PNG frames aligned to a shared global scale and foot-anchor
  - `preview_<unit>_ne.gif` — Looping visual preview
- `public/assets/terrain/`
  - `atlas.png` + `atlas.json` — 6 flat-edged 2:1 isometric diamond tiles (`grassland`, `plains`, `forest`, `hills`, `mountain`, `coast_water`) with visible dark ink grid edges (`256×256`, foot-anchored at `y = 0.94`)
- `public/assets/cities/ancient_city/`
  - `atlas.png` + `atlas.json` — Ancient walled settlement (`256×256`, foot-anchored at `y = 0.94`)

## Quick PixiJS 8 Usage

```ts
import { Assets, Sprite } from 'pixi.js';

const warriorSheet = await Assets.load('/assets/units/warrior/atlas.json');
const sprite = new Sprite(warriorSheet.textures['idle_ne.png']);
sprite.anchor.set(0.5, 0.9);
```
