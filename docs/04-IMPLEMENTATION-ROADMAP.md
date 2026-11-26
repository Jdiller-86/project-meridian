# 04 — Implementation Roadmap & Coding-Agent Guide

This document breaks Project Meridian into vertical-slice milestones designed to be executed directly by **Google Antigravity** or **OpenAI Codex**, with strict verification gates after every phase.

## 1. Coding-Agent Rules (Copy into Repo `AGENTS.md`)

When implementing features in this repository, follow these non-negotiable engineering rules:

1. **Strict `sim-core` Isolation:** `packages/sim-core` must compile and run under pure Node.js (`vitest`) with zero imports from `pixi.js`, `react`, `svelte`, or browser globals (`window`, `document`).

2. **Deterministic PRNG Only:** Never call `Math.random()` inside `packages/sim-core`. Always consume `nextRandom(state)` from `packages/sim-core/src/rng/`.

3. **Command-Driven Mutations:** UI components and AI modules never mutate `GameState` directly. Every state change goes through `applyCommand(state, cmd): CommandResult` and emits typed `SimEvent`s for the renderer.

4. **Data-Driven Content:** Never hardcode unit stats, tech costs, or civ bonuses inside logic files. Load all definitions from `packages/content/data/*.json` validated by Zod schemas.

5. **Test Before Rendering:** Every new mechanic (combat, Army merging, cultural borders, loyalty flipping) must have passing Vitest unit tests in `packages/sim-core/test/` before wiring UI or PixiJS visuals.

6. **Isometric Square Grid Only:** Use 2:1 diamond square-grid coordinates (`gridToIso` / `isoToGrid` with 8-directional Chebyshev neighbors and horizontal `x` wrap). Do not introduce hex math.

## 2. Phased Vertical-Slice Roadmap

### Phase 0 — Repo Scaffold & Content Schemas (Week 1)

* **Tasks:**

  * Initialize pnpm monorepo (`packages/content`, `packages/sim-core`, `apps/web`).

  * Define Zod schemas and initial JSON datasets for Ancient Era terrain, 6 units, 9 techs, 6 buildings, and 2 civilizations (`rome`, `egypt`).

  * Implement Mulberry32 PRNG, `GameState` types, and `applyCommand` skeleton.

  * Boot Vite + [PixiJS 8](https://pixijs.com/8.x/guides/getting-started/intro) empty canvas with pan/zoom camera and `gridToIso`/`isoToGrid` coordinate picking.

* **Exit Gate:** `pnpm test` passes schema + PRNG determinism tests; hovering over a `32 x 22` placeholder isometric diamond grid highlights the exact wrapped `(x, y)` coordinate.

### Phase 1 — Playable Ancient Era Vertical Slice (Weeks 2–4)

* **Tasks:**

  * Implement procedural **Continents** map generator (seeded, guaranteed balanced starts with food + nearby Iron/Horses).

  * Implement 8-directional A\* pathfinding, unit movement, fog of war (`UNEXPLORED` / `EXPLORED` / `VISIBLE`), and `FOUND_CITY`.

  * Implement city yield calculation, Food growth curve, Production queue, independent Gold and Science yields, and `END_TURN` resolution.

  * Implement **Civ Rev 2-style unit stacking**, `FORM_ARMY` (3 matching units → 3x Army), multi-round combat (`6` / `10` HP pips), and exact analytical win-probability preview.

  * Build minimal HTML/CSS HUD: Top Bar (Turn, Gold income, Science income, Active Tech), Bottom Unit/Stack Inspector (with Form Army button), City Modal, and End Turn button.

* **Exit Gate:** You can play 40 turns in the browser—exploring fog, founding 3 cities, merging an Army of Warriors/Archers, conquering a barbarian camp, and saving/reloading from IndexedDB with identical state.

### Phase 2 — Borders, Strategic Resources & AI Opponents (Weeks 5–8)

* **Tasks:**

  * Implement Civ III-style cultural border expansion (Levels 1–5), tile ownership pressure, automatic resource trade-network connection (auto-drawn roads), and visible **City Loyalty** flipping.

  * Implement deterministic **Utility AI** (`packages/sim-core/src/ai/`) for 4–6 AI civilizations: city founding, defense urgency, Army merging, tactical attacks, and transparent Diplomacy modifiers.

  * Add headless **AI-vs-AI Simulation Runner** (`pnpm sim-bench --games 50 --turns 150`) that logs average turn time, victory distribution, and zero-crash assertions.

* **Exit Gate:** 50 consecutive headless 6-civ AI games complete 150 turns with zero unhandled exceptions and `< 50ms` average AI turn time; human player can play a full competitive Ancient + Medieval match against 5 AI leaders.

### Phase 3 — Full 4-Era Content, 36 Techs & All 4 Victories (Weeks 9–12)

* **Tasks:**

  * Populate full `packages/content/data/*.json` for all 4 eras: 36 technologies, 18 units (including Naval transport/bombardment and Modern Aircraft/Tanks), 6 launch civilizations with era bonuses, and all Wonders.

  * Implement all **4 Victory Conditions** (Domination, Technology Spaceship countdown, Economic World Bank, Cultural United Nations) and the live Victory Progress drawer.

  * Tune combat, tech pacing, and AI victory-threat diplomacy using headless simulation benchmarks.

* **Exit Gate:** All 4 victory paths are verified by automated end-to-end tests and playable start-to-finish in 120–160 turns (\~2–3 hours).

### Phase 4 — Hand-Inked Living Cartography, Audio & Cross-Platform Wrap (Weeks 13–16)

* **Tasks:**

  * Replace placeholder shapes with **Hand-Inked Painted Cartography** 2x texture atlases (terrain, coastlines, rivers, 4-era cities, 18 units + triple-banner Armies).

  * Add animated living-map details: staggered 4-frame coastal surf, swaying forest canopy shader, city chimney smoke emitters, fluttering flags, animated road trade carts, march tweens, and combat spark/dust bursts.

  * Add Web Audio SFX (unit march, sword/cannon clash, horn on Army formation, parchment rustle on tech unlock, subtle era ambient bed).

  * Add PWA manifest + offline Service Worker, plus initial [Tauri 2.0](https://v2.tauri.app/start/) desktop wrapper and [Capacitor](https://capacitorjs.com/docs/getting-started) mobile build scripts.

* **Exit Gate:** Steady `60 FPS` on desktop and mobile browsers, `< 25` draw calls per frame, offline PWA install works, and Tauri desktop build boots cleanly.

## 3. Recommended First Prompt for Antigravity / Codex

Once you drop these four Markdown files into `docs/` in a new Git repository, you can kick off Phase 0 directly with:

> Read `docs/01-GDD.md`, `docs/02-SYSTEMS-MATH.md`, `docs/03-ARCHITECTURE.md`, and `docs/04-IMPLEMENTATION-ROADMAP.md`. Copy the Coding-Agent Rules from `04-IMPLEMENTATION-ROADMAP.md` into `AGENTS.md`, then implement **Phase 0** completely: scaffold the pnpm monorepo (`packages/content`, `packages/sim-core`, `apps/web`), create the Zod content schemas and Ancient Era JSON data, implement Mulberry32 + core `GameState` types + `gridToIso`/`isoToGrid` tests in Vitest, and stand up the PixiJS 8 isometric square-grid viewer with pan/zoom and wrapped tile hover highlighting. Verify with `pnpm test` and `pnpm build`.