# Project Meridian — Art Unification Action Plan (74.0 → 98+ / 100)

This plan converts the Project Meridian Art Direction Audit into an execution-ready roadmap to unify all 325 live art assets under one cohesive sketchbook watercolor identity and lock that standard into the repository so future assets never drift.

**Why ~98–99 / 100 is the practical target:** Hand-inked watercolor naturally carries slight brushstroke and wash variation between illustrations—that organic warmth is part of the [DESIGN.md](../DESIGN.md) identity. Reaching 98+ eliminates every structural style clash, alpha halo, and framing defect without sterilizing the art into flat vector graphics.

---

## Score Progression Roadmap

| Phase | Scope | Files Touched | Primary Rubric Gains | Projected Score |
| :--- | :--- | :--- | :--- | ---: |
| **Baseline** | Initial `main` (`474a392`) | 325 live assets | In-world 86.2 / Legacy UI 50.4 | **74.0 / 100** |
| **Phase 1** | Art Bible expansion + CI art gate + Anti-AI-ism protocol | `DESIGN.md`, `AGENTS.md`, `apps/web/scripts/check_art.py`, `docs/audit/art-acceptance-protocol.md` | Locks rules, prevents regression | **74.0** (locked) |
| **Phase 2** | Quick-win outliers + repo hygiene | 11 assets packaged (`project-meridian-phase2-art.zip`) + `pack-armies.py` rifleman officer + 2 legacy dirs | Intra-Family + Cross-Family | **~82.0 / 100** |
| **Phase 3** | HUD actions, controls, codex & icons | 32 UI medallions packaged (`project-meridian-phase3-ui-medallions.zip`) | Linework, Pigment, Halo → 0% | **~89.5 / 100** |
| **Phase 4** | Tech tree, era badges & app icons | 43 assets packaged (`project-meridian-phase4-techs-eras-icons.zip`) | Eliminates brass/glow split | **~96.5 / 100** |
| **Phase 5** | HUD chrome, folio & final audit | 32 chrome/folio assets | Full-screen visual unification | **~98.5 / 100** |

---

## Phase 1 — Expand `DESIGN.md` Into a 3-Tier Art Bible & Add a CI Gate (Completed)

- [x] Codify the **Three-Tier Style Contract** (Tier 1 Sketchbook Folio, Tier 2 Map Figures & World, Tier 3 Hand-Inked Parchment UI) and **Scale-to-Detail Budget** in `DESIGN.md`.
- [x] Add **Canonical Hex Palette Swatches** and the **Mandatory Negative Prompt Block** to `DESIGN.md`.
- [x] Document `.webp`/`.png` framing standards and shader-mask exemptions (`ambient/clouds/atlas.png`, `ui/chrome/population-inlay.png`).
- [x] Add `apps/web/scripts/check_art.py` enforcing alpha edge-halo risk (`≤ 2.0%`), isolated floating specks (`0`), edge-clipping, dark-ink ceiling (`≤ 12.0%`), duplicate detection, and `--proof` 4-panel visual inspection sheets.
- [x] Add `docs/audit/art-acceptance-protocol.md` and update `AGENTS.md` Rule #8 to enforce the Anti-AI-ism gate.

---

## Phase 2 — Quick-Win Outlier Repairs & Repo Hygiene (Packaged & Strict-Verified)

- [x] Generated, strictly verified (`11/11` passing `check_art.py --strict`), and packaged in `project-meridian-phase2-art.zip`: `city-ledger/citizen-worker.webp`, `city-ledger/projects/caravan.webp`, `advisors/seal.webp`, `events/chronicle.webp`, `events/defeat.webp`, `diplomacy/denounce.webp`, `diplomacy/declare-war.webp`, `title/plate.webp`, `ui/resources/toggle.webp`, `landmarks/frames/coal.png`, `landmarks/frames/barbarian_camp.png`.
- [ ] Unzip `project-meridian-phase2-art.zip` into repo root and push binary assets.
- [ ] Update rifleman officer layer in `apps/web/scripts/pack-armies.py` so `armies/portraits/rifleman.webp` uses a khaki Rifleman center officer.
- [ ] Deduplicate `improvements/mine.webp` vs `landmarks/frames/iron_mine.png` and prune unused legacy `assets/terrain/` & `assets/terrain_suite/` folders.

---

## Phase 3 — Establish the Sketchbook UI Anchor & Unify HUD Icons (Packaged & Strict-Verified)

- [x] Approved **Master Tier 3 Parchment UI Medallion Anchor** (`0.0%` halo, `1.3%` dark ink, verified at `32 px` over live grassland, ocean, and dark HUD chrome).
- [x] Generated, sliced, strictly verified (`32/32` passing), and packaged in `project-meridian-phase3-ui-medallions.zip`: `ui/actions/frames/*` (9), `ui/controls/frames/*` (8), `ui/yields/toggle.webp` (1), `ui/codex/frames/*` (6), `ui/icons/frames/*` (8).
- [ ] Unzip `project-meridian-phase3-ui-medallions.zip` into repo root, rebuild any packed UI atlases, and push binary assets.

---

## Phase 4 — Unify Tech Tree, Era Badges & App Icons (Packaged & Strict-Verified)

- [x] Generated, sliced, strictly verified (`43/43` passing, `0.0%` halo), and packaged in `project-meridian-phase4-techs-eras-icons.zip`: all 37 `ui/techs/frames/*.png` (Ancient, Medieval, Industrial, Modern), all 4 `ui/eras/frames/era_*.png`, and both PWA/desktop app icons (`icons/meridian-192.png`, `icons/meridian-512.png`).
- [ ] Unzip `project-meridian-phase4-techs-eras-icons.zip` into repo root, rebuild `ui/techs/atlas` & `ui/eras/atlas` if used, and push binary assets.

---

## Phase 5 — Sketchbook HUD Chrome, Folio & Final Re-Audit (~96.5 → ~98.5 / 100)

- [ ] **HUD Chrome (`ui/chrome/`, 17 files + `ui/frames/dark_panel.png`):** Replace dark carved wood (`topbar_wood`, `topbar_left`, `topbar_right`, `topbar_strip`) and glossy gold (`btn_gold`, `progress_fill`, `turn-hourglass`, `city-seal`) with hand-inked vellum/parchment bars and matte watercolor controls.
- [ ] **Folio Controls (`ui/folio/`, 11 files):** Harmonize remaining dark metallic/wood controls with the `#F4EDDE` sketchbook folio system.
- [ ] **Final Verification:** Run `python3 apps/web/scripts/check_art.py --strict` (0 violations), run Playwright visual checks at `1280px` and `390px`, and re-run the 5-dimension audit to verify **97–99 / 100**.
