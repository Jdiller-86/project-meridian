# Project Meridian — Art Unification Action Plan (74.0 → 98+ / 100)

This plan converts the Project Meridian Art Direction Audit into an execution-ready roadmap to unify all 325 live art assets under one cohesive sketchbook watercolor identity and lock that standard into the repository so future assets never drift.

**Why ~98–99 / 100 is the practical target:** Hand-inked watercolor naturally carries slight brushstroke and wash variation between illustrations—that organic warmth is part of the [DESIGN.md](../DESIGN.md) identity. Reaching 98+ eliminates every structural style clash, alpha halo, and framing defect without sterilizing the art into flat vector graphics.

---

## Score Progression Roadmap

| Phase | Scope | Files Touched | Primary Rubric Gains | Projected Score |
| :--- | :--- | :--- | :--- | ---: |
| **Baseline** | Current `main` (`474a392`) | 325 live assets | In-world 86.2 / Legacy UI 50.4 | **74.0 / 100** |
| **Phase 1** | Art Bible expansion + CI art gate | `DESIGN.md`, `AGENTS.md`, `apps/web/scripts/check_art.py` | Locks rules, prevents regression | **74.0** (locked) |
| **Phase 2** | Quick-win outliers + repo hygiene | 12 assets + 2 legacy dirs | Intra-Family + Cross-Family | **~82.0 / 100** |
| **Phase 3** | HUD actions, controls, codex & icons | 35 UI icon assets | Linework, Pigment, Halo → 0% | **~89.5 / 100** |
| **Phase 4** | Tech tree, era badges & app icons | 43 medallion/icon assets | Eliminates brass/glow split | **~96.5 / 100** |
| **Phase 5** | HUD chrome, folio & final audit | 32 chrome/folio assets | Full-screen visual unification | **~98.5 / 100** |

---

## Phase 1 — Expand `DESIGN.md` Into a 3-Tier Art Bible & Add a CI Gate (Completed)

- [x] Codify the **Three-Tier Style Contract** (Tier 1 Sketchbook Folio, Tier 2 Map Figures & World, Tier 3 Hand-Inked Parchment UI) in `DESIGN.md`.
- [x] Add **Canonical Hex Palette Swatches** and the **Mandatory Negative Prompt Block** to `DESIGN.md`.
- [x] Document `.webp`/`.png` framing standards and shader-mask exemptions (`ambient/clouds/atlas.png`, `ui/chrome/population-inlay.png`).
- [x] Add `apps/web/scripts/check_art.py` enforcing alpha edge-halo risk (`≤ 2.0%`), isolated floating specks (`0`), dark-ink ceiling (`≤ 12.0%`), and duplicate detection.
- [x] Update `AGENTS.md` Rule #8 to mandate `check_art.py --strict` and `#F4EDDE` / `#FF00FF` verification before committing new art.

---

## Phase 2 — Quick-Win Outlier Repairs & Repo Hygiene (74.0 → ~82.0 / 100)

### Targeted Asset Fixes (12 Files)

- [ ] `apps/web/public/assets/armies/portraits/rifleman.webp` — Replace the center Napoleonic blue-coat Musketman with a khaki Rifleman matching `units/rifleman` and the flanking soldiers.
- [ ] `apps/web/public/assets/city-ledger/citizen-worker.webp` — Redraw in Tier 1 sketchbook watercolor (removing heavy comic-cel outlines and orange shading) to match `advisors/*` and `city-ledger/projects/*`.
- [ ] `apps/web/public/assets/city-ledger/projects/caravan.webp` — Place onto the uniform `#F4EDDE` warm parchment square background shared by the other 24 `city-ledger/projects/*.webp` cards.
- [ ] `apps/web/public/assets/advisors/seal.webp` — Replace the dark metallic embossed square with a hand-inked sepia compass seal on warm parchment (matching `title/rose.webp` and the 5 advisor portraits).
- [ ] `apps/web/public/assets/diplomacy/declare-war.webp` — Replace the glossy 3D red ribbon banner with a hand-inked parchment scroll/crossed-blades wax-wash emblem matching `declare_friendship.webp` and `send_delegation.webp`.
- [ ] `apps/web/public/assets/diplomacy/denounce.webp` — Repaint the glossy 3D red wax seal as a flat, matte watercolor brick-red broken seal with fine sepia ink cracks.
- [ ] `apps/web/public/assets/events/chronicle.webp` — Repaint the glossy orange leather book as a light hand-inked linen/parchment journal matching `title/field-guide.webp` and `events/great-person.webp`.
- [ ] `apps/web/public/assets/events/defeat.webp` — Repaint the flat vector crimson split seal in loose sepia ink and diluted brick-red watercolor wash.
- [ ] `apps/web/public/assets/title/plate.webp` — Replace the dark teal beveled metal nameplate with a hand-inked vellum/slate watercolor ribbon bar.
- [ ] `apps/web/public/assets/ui/resources/toggle.webp` — Replace the glossy 3D purple crystal with a hand-inked watercolor gem/resource cluster matching `landmarks/frames/gems.png`.
- [ ] `apps/web/public/assets/landmarks/frames/coal.png` — Soften the heavy black outline and high-contrast orange banding to match `stone.png` and `gems.png`.
- [ ] `apps/web/public/assets/landmarks/frames/barbarian_camp.png` — Dial back tent crimson saturation slightly to match the muted brick wash of `events/village.webp`.

### Repo Hygiene & Cleanup

- [ ] **Deduplicate mine asset:** Differentiate `improvements/mine.webp` from `landmarks/frames/iron_mine.png` (or intentionally share one source).
- [ ] **Prune unused legacy terrain folders:** Verify no build script or test references `apps/web/public/assets/terrain/` or `apps/web/public/assets/terrain_suite/` (only `terrain_connected/` ships in `sw.js`), then archive or remove them.

---

## Phase 3 — Establish the Sketchbook UI Anchor & Unify HUD Icons (~82.0 → ~89.5 / 100)

- [ ] **Master UI Medallion Anchor:** Approve one canonical Tier 3 circular parchment medallion (`#F4EDDE` disc, thin hand-drawn double sepia/antique-brass ring `#6B5335`, zero rivets/bevels/glow, `0.0%` halo).
- [ ] **Batch 3A · Unit Actions (`ui/actions/frames/`, 9 files):** `attack`, `end_turn`, `form_army`, `fortify`, `found_city`, `loyalty_warn`, `move_stack`, `rest`, `rush_buy` (plus rebuild atlas).
- [ ] **Batch 3B · Topbar Controls (`ui/controls/frames/`, 8 files):** `ctrl_audio_mute`, `ctrl_audio_on`, `ctrl_close`, `ctrl_fx`, `ctrl_grid`, `ctrl_load`, `ctrl_new_game`, `ctrl_save`.
- [ ] **Batch 3C · Codex Medallions (`ui/codex/frames/`, 6 files):** `cat_buildings`, `cat_civs`, `cat_techs`, `cat_terrain`, `cat_units`, `codex_button`.
- [ ] **Batch 3D · Yield & Status Icons (`ui/icons/frames/`, 8 files + `ui/yields/`, 4 files):** Unify `culture`, `diplomacy`, `food`, `gold`, `happiness`, `production`, `science`, `victory` and `ui/yields/toggle.webp`.

---

## Phase 4 — Unify Tech Tree, Era Badges & App Icons (~89.5 → ~96.5 / 100)

- [ ] **Batch 4A · Ancient Techs (10):** `alphabet`, `bronze_working`, `code_of_laws`, `currency`, `horseback_riding`, `iron_working`, `masonry`, `pottery`, `writing`, `construction`.
- [ ] **Batch 4B · Medieval Techs (9):** `banking`, `celestial_navigation`, `chivalry`, `democracy`, `engineering`, `feudalism`, `mathematics`, `monarchy`, `navigation`.
- [ ] **Batch 4C · Industrial Techs (9):** `economics`, `gunpowder`, `industrialization`, `medicine`, `metallurgy`, `railroads`, `rifling`, `steam_power`, `university`.
- [ ] **Batch 4D · Modern Techs (9):** `combustion`, `computers`, `electricity`, `flight`, `mass_production`, `nuclear_power`, `radio`, `rocketry`, `space_flight`.
- [ ] **Era Badges (`ui/eras/frames/`, 4 files):** Repaint `era_ancient`, `era_medieval`, `era_industrial`, `era_modern` to match `*-panorama.webp`.
- [ ] **App Icons (`apps/web/public/icons/`, 2 files):** Redesign `meridian-192.png` and `meridian-512.png` around the hand-inked compass rose / red sail on warm parchment.

---

## Phase 5 — Sketchbook HUD Chrome, Folio & Final Re-Audit (~96.5 → ~98.5 / 100)

- [ ] **HUD Chrome (`ui/chrome/`, 17 files + `ui/frames/dark_panel.png`):** Replace dark carved wood (`topbar_wood`, `topbar_left`, `topbar_right`, `topbar_strip`) and glossy gold (`btn_gold`, `progress_fill`, `turn-hourglass`, `city-seal`) with hand-inked vellum/parchment bars and matte watercolor controls.
- [ ] **Folio Controls (`ui/folio/`, 11 files):** Harmonize remaining dark metallic/wood controls with the `#F4EDDE` sketchbook folio system.
- [ ] **Final Verification:** Run `python3 apps/web/scripts/check_art.py --strict` (0 violations), run Playwright visual checks at `1280px` and `390px`, and re-run the 5-dimension audit to verify **97–99 / 100**.
