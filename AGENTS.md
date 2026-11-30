# Project Meridian — Coding-Agent Rules

When implementing features in this repository, follow these non-negotiable engineering rules:

1. **Strict `sim-core` Isolation:** `packages/sim-core` must compile and run under pure Node.js (`vitest`) with zero imports from `pixi.js`, `react`, `svelte`, or browser globals (`window`, `document`).
2. **Deterministic PRNG Only:** Never call `Math.random()` inside `packages/sim-core`. Always consume `nextRandom(state)` from `packages/sim-core/src/rng/`.
3. **Command-Driven Mutations:** UI components and AI modules never mutate `GameState` directly. Every state change goes through `applyCommand(state, cmd): CommandResult` and emits typed `SimEvent`s for the renderer.
4. **Data-Driven Content:** Never hardcode unit stats, tech costs, or civ bonuses inside logic files. Load all definitions from `packages/content/data/*.json` validated by Zod schemas.
5. **Test Before Rendering:** Every new mechanic (combat, Army merging, cultural borders, loyalty flipping) must have passing Vitest unit tests in `packages/sim-core/test/` before wiring UI or PixiJS visuals.
6. **Isometric Square Grid Only:** Use 2:1 diamond square-grid coordinates (`gridToIso` / `isoToGrid` with 8-directional Chebyshev neighbors and horizontal `x` wrap). Do not introduce hex math.
7. **Publish completed requests:** After verifying each completed change, push it to GitHub and publish a new release with the desktop packages, web build, and checksums.
8. **Artwork:** Before generating or revising game images, read [the visual design guide](DESIGN.md) (including its three-tier style contract and canonical palette) and inspect its menu painting reference. Match the game's pen-and-watercolor sketchbook style. For each artwork change, complete the [asset styling checklist](docs/audit/asset-styling-checklist.md), run `python3 apps/web/scripts/check_art.py --path <changed-path> --strict`, and inspect cutouts on both parchment (`#F4EDDE`) and magenta (`#FF00FF`). For unit and army art, also run `python3 apps/web/scripts/unit_ink.py` and inspect the shipped artwork in the game.
