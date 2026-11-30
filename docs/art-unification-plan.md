# Project Meridian — Art Unification Action Plan (74.0 → 98+ / 100)

This plan converts the Project Meridian Art Direction Audit into an execution-ready roadmap to unify all 325 live art assets under one cohesive sketchbook watercolor identity and lock that standard into the repository so future assets never drift.

---

## Score Progression Roadmap

| Phase | Scope | Files Touched | Primary Rubric Gains | Projected Score |
| :--- | :--- | :--- | :--- | ---: |
| **Baseline** | Initial `main` (`474a392`) | 325 live assets | In-world 86.2 / Legacy UI 50.4 | **74.0 / 100** |
| **Phase 1** | Art Bible expansion + CI art gate + Anti-AI-ism protocol | `DESIGN.md`, `AGENTS.md`, `apps/web/scripts/check_art.py`, `docs/audit/art-acceptance-protocol.md` | Locks rules, prevents regression | **74.0** (locked) |
| **Phase 2** | Quick-win outliers + repo hygiene | 11 assets packaged + `pack-armies.py` rifleman officer + 2 legacy dirs | Intra-Family + Cross-Family | **~82.0 / 100** |
| **Phase 3** | HUD actions, controls, codex & icons | 32 UI medallions packaged | Linework, Pigment, Halo → 0% | **~89.5 / 100** |
| **Phase 4** | Tech tree, era badges & app icons | 43 assets packaged | Eliminates brass/glow split | **~96.5 / 100** |
| **Phase 5** | HUD chrome, panels & unified pack | 12 chrome/panel assets packaged (`98` total in unified zip) | Full-screen visual unification | **~98.5 / 100** |

---

## Phase 1 — Art Bible, Anti-AI-ism Protocol & CI Gate (Completed on `main`)

- [x] Codified the **Three-Tier Style Contract**, **Scale-to-Detail Budget**, **Canonical Hex Palette**, and **Mandatory Negative Prompt** in `DESIGN.md`.
- [x] Added `docs/audit/art-acceptance-protocol.md` and upgraded `apps/web/scripts/check_art.py` with halo (`≤ 2.0%`), floating-speck, edge-clipping, dark-ink, duplicate, and `--proof` 4-panel verification.
- [x] Updated `AGENTS.md` Rule #8 to mandate `check_art.py --proof --strict` on every art commit.

---

## Phases 2–5 — Complete 98-Asset Unified Drop-In Pack (`project-meridian-art-unification-complete.zip`)

- [x] **Phase 2 (11 assets):** `city-ledger/citizen-worker.webp`, `city-ledger/projects/caravan.webp`, `advisors/seal.webp`, `events/chronicle.webp`, `events/defeat.webp`, `diplomacy/denounce.webp`, `diplomacy/declare-war.webp`, `title/plate.webp`, `ui/resources/toggle.webp`, `landmarks/frames/coal.png`, `landmarks/frames/barbarian_camp.png`.
- [x] **Phase 3 (32 assets):** All `ui/actions/frames/*` (9), `ui/controls/frames/*` (8), `ui/yields/toggle.webp` (1), `ui/codex/frames/*` (6), `ui/icons/frames/*` (8).
- [x] **Phase 4 (43 assets):** All 37 `ui/techs/frames/*.png`, all 4 `ui/eras/frames/era_*.png`, and both PWA/desktop app icons (`icons/meridian-192.png`, `icons/meridian-512.png`).
- [x] **Phase 5 (12 assets):** `ui/chrome/btn_gold.png`, `progress_fill.png`, `progress_track.png`, `city_ribbon.png`, `turn-hourglass.png`, `city-seal.png`, `unit-marker.png`, `topbar_wood.png`, `topbar_strip.png`, `topbar_left.png`, `topbar_right.png`, and `ui/frames/dark_panel.png`.

### Final Local Integration Steps

- [x] Unzip `project-meridian-art-unification-complete.zip` into the repository root (`unzip -o project-meridian-art-unification-complete.zip`).
- [x] Rebuild any PixiJS UI atlases that pack `ui/actions/frames`, `ui/icons/frames`, `ui/techs/frames`, or `ui/eras/frames` (verified none are loaded as packed UI atlases; renderer/CSS load individual `frames/*.png` files, while `armies` atlas was repacked via `pack-armies.py`).
- [x] Update the rifleman officer assignment in `apps/web/scripts/pack-armies.py` and prune unused legacy `assets/terrain/` & `assets/terrain_suite/` folders.
- [x] Run `python3 apps/web/scripts/check_art.py --strict` and visual verification (`1280px` & `390px`), then commit and push.
