# 03 — Technical Architecture & Implementation Spec

This document specifies the web-first monorepo architecture, TypeScript data contracts, **2:1 isometric square-grid** math, **[PixiJS 8](https://pixijs.com/8.x/guides/getting-started/intro)** living-cartography rendering pipeline, and cross-platform packaging path via **[Tauri 2.0](https://v2.tauri.app/start/)** and **[Capacitor](https://capacitorjs.com/docs/getting-started)**.

---

## 1. Monorepo Layout (pnpm Workspaces + Vite)

Keep strict package boundaries so coding agents (Google Antigravity / OpenAI Codex) can test simulation changes in milliseconds without booting a browser.

```text
project-meridian/
├── package.json                 # pnpm workspaces + root scripts (dev, test, sim-bench, build)
├── pnpm-workspace.yaml
├── docs/                        # 01-GDD.md, 02-SYSTEMS-MATH.md, 03-ARCHITECTURE.md, 04-IMPLEMENTATION-ROADMAP.md
├── packages/
│   ├── content/                 # Pure JSON + Zod schemas for techs, units, civs, buildings, terrain
│   │   ├── src/schemas.ts
│   │   └── data/{techs,units,civs,buildings,resources,terrain}.json
│   └── sim-core/                # ZERO DOM / ZERO PixiJS / ZERO React dependencies
│       ├── src/
│       │   ├── state/           # GameState, Tile, City, Unit, Civ interfaces
│       │   ├── commands/        # Command union types + pure reducer applyCommand(state, cmd)
│       │   ├── systems/         # combat.ts, economy.ts, borders.ts, mapgen.ts, pathfinding.ts, victory.ts
│       │   ├── ai/              # utilityAI.ts, tacticalAI.ts, diplomacyAI.ts
│       │   ├── rng/             # Mulberry32 deterministic PRNG
│       │   └── index.ts
│       └── test/                # Vitest unit tests + headless 100-game AI balance runner
└── apps/
    └── web/                     # Vite + TypeScript + PixiJS 8 + React (or Svelte) HUD
        ├── src/
        │   ├── renderer/        # IsoCamera, TileLayer, BorderLayer, AmbientFXLayer, UnitLayer, FogLayer
        │   ├── ui/              # TopBar, CityModal, TechTreeModal, CombatPreview, DiplomacyDrawer, VictoryDrawer
        │   ├── store/           # Thin bridge subscribing to sim-core snapshots & dispatching GameCommands
        │   ├── storage/         # IndexedDB save/load + JSON import/export
        │   └── main.ts
        ├── public/assets/       # 2x TexturePacker atlases (hand-inked tiles, units, animated FX)
        └── vite.config.ts
```

### Hard Architectural Invariant

`packages/sim-core` MUST NEVER import `pixi.js`, `react`, `window`, `document`, or `Math.random()`. All randomness flows through `state.rngState` via Mulberry32 so any match can be replayed identically from `(seed, commandLog[])`.

---

## 2. Core TypeScript Contracts (`packages/sim-core`)

```ts
export type CivId = string;
export type UnitId = string;
export type CityId = string;
export type TechId = string;

export interface GridCoord {
  x: number; // wraps modulo map.width (cylindrical East-West)
  y: number; // clamped [0, map.height - 1]
}

export type TerrainType =
  | 'grassland' | 'plains' | 'forest' | 'hills'
  | 'desert' | 'tundra' | 'mountain' | 'coast' | 'ocean';

export type ResourceId =
  | 'horses' | 'iron' | 'saltpeter' | 'coal' | 'oil'
  | 'spices' | 'silk' | 'gems' | 'wine' | 'dye' | 'ivory'
  | 'wheat' | 'cattle' | 'fish' | 'gold_ore' | 'stone';

export interface Tile {
  x: number;
  y: number;
  terrain: TerrainType;
  hasRiver: boolean;
  riverEdges: number;        // 4-bit mask (N=1, E=2, S=4, W=8) for hand-inked river rendering
  resource: ResourceId | null;
  ownerCivId: CivId | null;
  ownerCityId: CityId | null;
  hasRoad: boolean;
  hasRailroad: boolean;
  hasRuins: boolean;
}

export interface Unit {
  id: UnitId;
  typeId: string;            // references packages/content/data/units.json
  ownerCivId: CivId;
  pos: GridCoord;
  hp: number;                // 6 max for single unit, 10 max for Army
  maxHp: number;
  movesLeft: number;
  isArmy: boolean;           // true when 3 matching units merged (Civ Rev 2 style)
  veteranTier: 0 | 1 | 2;    // 0 = Regular, 1 = Veteran (+50%), 2 = Elite (+75%)
  winsCount: number;
  fortified: boolean;
  cargoUnitIds: UnitId[];    // for Galleys / Caravels / Transports
}

export interface City {
  id: CityId;
  name: string;
  ownerCivId: CivId;
  isCapital: boolean;
  pos: GridCoord;
  population: number;
  foodProgress: number;
  productionQueue: Array<{ kind: 'unit' | 'building' | 'wonder'; id: string }>;
  productionProgress: number;
  buildings: string[];
  cultureTotal: number;
  borderLevel: number;       // 1..5
  loyalty: number;           // 0..100 (flips to rival at 0)
  focus: 'balanced' | 'food' | 'production' | 'trade';
  lockedTiles: GridCoord[];
}

export interface Civilization {
  id: CivId;
  templateId: string;        // 'rome' | 'egypt' | 'greece' | 'mongolia' | 'england' | 'america'
  isHuman: boolean;
  era: 1 | 2 | 3 | 4;
  gold: number;
  scienceRate: number;       // 0.0 to 1.0 in 0.1 steps
  activeTechId: TechId | null;
  techProgress: number;
  unlockedTechs: TechId[];
  culturalMilestones: number;
  spaceshipModules: string[];
  exploredBitset: number[];  // compact per-civ visibility storage
  visibleBitset: number[];
}

export interface GameState {
  version: number;
  seed: number;
  rngState: number;
  turn: number;
  activeCivIndex: number;
  map: { width: number; height: number; tiles: Tile[] };
  civs: Civilization[];
  cities: Record<CityId, City>;
  units: Record<UnitId, Unit>;
  diplomacy: Record<string, { status: 'war' | 'peace' | 'alliance'; score: number; deals: unknown[] }>;
  winner: { civId: CivId; victoryType: 'domination' | 'tech' | 'economic' | 'cultural' } | null;
}
```

### Command & Event Pattern

Every player or AI action dispatches a plain JSON-serializable `GameCommand`:

```ts
export type GameCommand =
  | { type: 'MOVE_UNIT'; unitId: UnitId; path: GridCoord[]; moveStack?: boolean }
  | { type: 'ATTACK_TILE'; attackerId: UnitId; target: GridCoord }
  | { type: 'FORM_ARMY'; tile: GridCoord; unitTypeId: string }
  | { type: 'FORTIFY_UNIT'; unitId: UnitId }
  | { type: 'FOUND_CITY'; settlerId: UnitId; name?: string }
  | { type: 'SET_PRODUCTION'; cityId: CityId; kind: 'unit' | 'building' | 'wonder'; id: string }
  | { type: 'RUSH_BUY'; cityId: CityId }
  | { type: 'SET_CITY_FOCUS'; cityId: CityId; focus: City['focus'] }
  | { type: 'SET_SCIENCE_RATE'; civId: CivId; rate: number }
  | { type: 'SELECT_TECH'; civId: CivId; techId: TechId }
  | { type: 'END_TURN'; civId: CivId };

export interface CommandResult {
  nextState: GameState;
  events: SimEvent[]; // consumed by PixiJS to trigger march tweens, combat sparks, border pop, SFX
}
```

---

## 3. Isometric 2:1 Square-Grid Projection & Picking

All map coordinates use a **2:1 diamond isometric projection** (logical tile width `TILE_W = 128`, tile height `TILE_H = 64`; authored at `256 x 128` @2x for Retina clarity in the hand-inked style).

```ts
export const TILE_W = 128;
export const TILE_H = 64;

export function gridToIso(gx: number, gy: number): { sx: number; sy: number } {
  return {
    sx: (gx - gy) * (TILE_W / 2),
    sy: (gx + gy) * (TILE_H / 2),
  };
}

export function isoToGrid(sx: number, sy: number): GridCoord {
  const gx = Math.floor((sx / (TILE_W / 2) + sy / (TILE_H / 2)) / 2);
  const gy = Math.floor((sy / (TILE_H / 2) - sx / (TILE_W / 2)) / 2);
  return { x: gx, y: gy };
}
```

- **Cylindrical Wrapping in Viewport:** Because `x` wraps horizontally (`0..width-1`), the renderer renders a sliding window of visible tiles `[camMinX..camMaxX]` using `wrapX(gx, map.width)` so panning infinitely East or West is seamless with zero seam glitches.
- **Painter's Algorithm Depth Sorting:** Every tile, city sprite, and unit stack sorts cleanly by `zIndex = (gx + gy) * 10 + subLayerOffset` (terrain `0`, roads/rivers `1`, resources `2`, buildings/cities `3`, units `4`, floating banners/HP pips `5`).

---

## 4. PixiJS 8 Living-Cartography Rendering Pipeline

Built on [PixiJS 8](https://pixijs.com/8.x/guides/getting-started/intro) (WebGPU with automatic WebGL 2 fallback) with smooth continuous zoom (`0.45x` strategic overview to `2.0x` close-up) using mipmapped 2x texture atlases so hand-inked linework stays sharp without shimmering.

### Scene Graph Layers (Bottom to Top)

1. **`TerrainLayer`:** Base watercolor/gouache isometric tiles + animated 4-frame coastal shoreline surf tiles (staggered phase offset per `(x, y)` so waves ripple organically rather than pulsing in unison).
2. **`RiverRoadLayer`:** Auto-tiled hand-inked river splines, dirt/paved roads, and tiny animated trade carts interpolated along road paths between connected cities.
3. **`BorderLayer`:** Crisp dashed/painted civilization border strokes along tile edges where `tile.ownerCivId !== neighbor.ownerCivId`, plus subtle tinted territory wash (`alpha: 0.14`).
4. **`FeatureCityLayer`:** Forests (gentle wind-sway vertex shader or 3-frame spritesheet), Hills, Mountains, animated Resource nodes (spinning mine derrick, grazing cattle, shimmering fish), and multi-era City sprites with lightweight rising chimney smoke particles.
5. **`UnitStackLayer`:** Active unit or 3-banner Army sprite, stack count badge (`x3`), veteran star icon, HP pip bar, and smooth `220ms` tile-to-tile march tweens + `350ms` combat clash dust/spark bursts triggered by `SimEvent`s.
6. **`FogLayer`:** Drifting parchment-cloud sprites on `UNEXPLORED` tiles and warm sepia desaturation on `EXPLORED` (out-of-sight) tiles.
7. **`OverlayLayer`:** Hover tile highlight, 8-directional movement range tint, A* dotted path preview, and live combat odds callout.

### Performance Budgets (Target: 60 FPS on Mid-Range Laptops & Phones)

- **Viewport Culling:** Only instantiate/enable display objects for tiles intersecting the active camera frustum (`~120–220` visible tiles at typical zoom).
- **Atlas Packing:** Pack terrain, structures, units, and FX into `<= 4` `2048x2048` WebP/PNG atlases to keep draw calls under `25` per frame.
- **Ambient Animation Throttle:** Pause non-essential ambient particles (chimney smoke, water glints) automatically if frame time exceeds `20ms` or when the user toggles "Battery Saver" mode.

---

## 5. HTML/CSS Strategy HUD & Persistence

- **Why HTML/CSS Overlay over PixiJS:** Strategy games are 50% map and 50% crisp typography (tech trees, city build queues, diplomacy modifiers, combat breakdowns). Rendering the HUD in React/Svelte + CSS on top of the full-screen `<canvas>` gives accessible keyboard navigation, instant responsive mobile layouts, and zero blurry canvas text.
- **Persistence (Local-First):**
  - Auto-save `GameState` JSON + `commandLog` to browser **IndexedDB** at the start of every turn (compressed with native browser `CompressionStream('gzip')` to keep saves under `150 KB`).
  - One-click `.meridian.json` export/import for sharing saves or reproducing bug reports.

---

## 6. Cross-Platform Packaging Path

Because the entire app is a static Vite bundle (`dist/`) with zero server requirement for v1:

- **Web / PWA (Primary Launch):** Host on any static edge host or self-hosted Caddy server with a Service Worker for full offline play.
- **Desktop (Windows / macOS / Linux):** Wrap `apps/web/dist` with [Tauri 2.0](https://v2.tauri.app/start/) for tiny native binaries, native file-dialog saves, and optional Steamworks integration later.
- **Mobile (iOS / Android):** Wrap `apps/web/dist` with [Capacitor](https://capacitorjs.com/docs/getting-started) (or Tauri 2.0 Mobile), enabling touch pinch-zoom, safe-area HUD insets, and native haptics on combat clashes and End Turn.
