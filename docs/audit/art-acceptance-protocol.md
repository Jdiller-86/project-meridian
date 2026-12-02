# Project Meridian — Art Acceptance & Anti-AI-ism Protocol

Every new or revised image asset **must** pass this binary gate before it can be committed to `apps/web/public/`. **Any single Hard Reject trigger fails the asset immediately**—do not rationalize, patch over, or ship "close enough" generations.

---

## 1. Hard Automatic Reject Triggers (Zero Tolerance)

Reject and regenerate immediately if **any** of the following appear at full resolution, at play scale, or on the `#FF00FF` magenta stress test:

### A. Anatomy, Geometry & Object Hallucinations
- Extra, missing, fused, or rubbery fingers/hands, or distorted wrists/elbows.
- Asymmetric or melted facial features, misaligned eyes, or dead "uncanny" stares (Tier 1 portraits must look observantly drawn from life; Tier 2 map figures must keep blank face planes).
- Floating, disconnected, bent, or impossibly proportioned weapon hafts, spear shafts, reins, bowstrings, or oars.
- Nonsensical mechanical geometry: warped wheels, broken spokes, floating gears, asymmetric hulls/wings, or melted artillery carriages.
- **Garbled AI pseudo-text, faux runes, or smeared lettering** on books, scrolls, maps, banners, or badges (text must be omitted so live UI typography renders it, or reduced to tiny purely decorative horizontal ink strokes).

### B. Visible "AI-isms" & Materiality Violations
- **Plastic, airbrushed, or 3D-rendered shading** (smooth digital gradients, glossy specular highlights on cloth/stone/wood/skin, or toy-like ambient occlusion).
- **Blanket amber/orange AI filter** or cinematic orange-and-teal color grading that kills the warm ivory paper ground (`#F4EDDE`).
- **Glowing FX:** neon, plasma, lightning arcs, magical rim-lights, fire bloom, or glowing aura halos.
- **Smeared "watercolor filter" noise** without deliberate sepia dip-pen contour structure underneath.
- **Generic stock-fantasy / overly symmetrical faces** or plush/chibi proportions that violate `DESIGN.md`'s wry, angular storybook hand.
- **Sticker borders or fake paper rectangles** floating inside transparent cutouts.

### C. Scale-to-Detail & Readability Violations
- **Over-detailed micro-clutter ("AI greebling"):** Packing tiny tick marks, filigree, dense crosshatching, or intricate ornaments into small assets (`≤ 160 px` display size) that collapse into noisy visual buzz when downscaled to `32–64 px`. Every asset must respect the **Scale-to-Detail Budget** in [DESIGN.md](../../DESIGN.md).
- Silhouette collapses into mud at actual smallest in-game display size (`32 px` for portraits/medallions, `48–64 px` for map sprites) or loses value separation in grayscale.

### D. Historical, Era & Role Contamination
- Wrong era uniform, headgear, or weapon bleeding into a unit or army portrait (e.g., a Napoleonic Musketman standing inside a Rifleman squad).
- Wrong projection on map structures or terrain additions (must hold strict **2:1 isometric perspective**).
- Background framing mismatch (e.g., transparent background inside `city-ledger/projects/` or `advisors/`, or an opaque square inside a transparent sprite family).

### E. Cutout & Technical Failures
- Any failure of `python3 apps/web/scripts/check_art.py --strict`:
  - Alpha edge-halo risk **`> 2.0%`** (white/grey matte fringe on `#FF00FF`).
  - Isolated floating specks **`> 0`**.
  - Edge clipping on transparent cutouts (`edge_clipped`).
  - Dark-ink density **`> 12.0%`** on non-mask art (catches heavy black outlines and dark wood/metal).

The release check includes the source frames used to build live atlases. The [reference art list](../../apps/web/scripts/reference-art.json) identifies the Ancient city prototype and the retired ground, fog and road drawings. The build omits those files from game packages and the checker counts their warnings separately. Run `--include-reference --strict` to include those files and their duplicate exports. A direct `--path` check always evaluates the selected files. Pine-cloth panels and the thin territory boundary use deliberately dark pigment. The white unit-footing wash takes its color from the owning civilization at runtime, so its white fringe is judged after tinting.

---

## 2. Mandatory 5-Step Acceptance Pipeline

No asset may be merged or committed without completing all five steps in order:

1. **Anchor-Paired Generation:** Always pass the Tier Anchor (`assets/title/chart.webp` for Tier 1, `assets/units/warrior/` + `settler/` for Tier 2, or the approved Parchment UI Seal for Tier 3) alongside the asset being replaced or its nearest shipped neighbor, using the Scale-to-Detail Budget, Canonical Palette, and Mandatory Negative Prompt from [DESIGN.md](../../DESIGN.md).
2. **Automated Quantitative Gate:** Run:
   ```bash
   python3 apps/web/scripts/check_art.py --path <candidate> --proof /tmp/proof.png --strict
   ```
   The command must exit `0` with `Flagged assets: 0`.
3. **4-Panel Visual Proof Inspection:** Inspect the generated 4-panel proof sheet (`/tmp/proof.png`):
   - **Panel 1 (`#F4EDDE` Parchment):** Verify pen-and-wash feel, paper highlights, and palette harmony.
   - **Panel 2 (`#FF00FF` Magenta):** Verify zero white/grey edge halos, zero stray specks, and clean alpha.
   - **Panel 3 (1:1 Tier Anchor Comparison):** Verify the candidate looks drawn by the *same artist* as the anchor.
   - **Panel 4 (Play Scale `64/48/32 px` + Grayscale):** Verify silhouette clarity, scale-appropriate simplicity, and value contrast without relying on color.
4. **Targeted Regeneration Loop (Max 3 Attempts):** If any Hard Reject trigger fires, log the exact defect, add an explicit counter-constraint to the negative prompt, and regenerate. **If an asset still fails after 3 attempts, stop and escalate for manual review or prompt redesign—never commit a failing asset.**
5. **Sign-Off & Prompt Logging:**
   - New **Tier Anchors** and high-visibility hero/portrait replacements require explicit visual sign-off on the before/after + 4-panel proof sheet before committing.
   - Record the final accepted prompt in [docs/audit/artwork-prompts.txt](artwork-prompts.txt) and complete [docs/audit/asset-styling-checklist.md](asset-styling-checklist.md).
