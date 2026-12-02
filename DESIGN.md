# Project Meridian art direction

**Frog and Toad with a little more edge.** Imagine an illustrator keeping a travel sketchbook. The menu’s little red sail is a good measure of how much a few strokes and one patch of color can say. Use the sailing chart as the material reference for every new image. [Menu painting](apps/web/public/assets/title/chart.webp)

## Ink, wash and paper

Start with a fine warm-sepia pen. Let a line wander, break where light catches an edge, or double back once where the artist searched for a shape. Spend the darkest marks on the feature that carries the drawing. A few short hatches under a chin or a roof can do the work of a fully shaded plane.

Let the warm ivory paper supply the light on cheeks, sleeves and stone. Float a few uneven washes of moss, slate, straw, faded brick or umber over the drawing. Let a wash pool at one edge and disappear at the other. Use a firm edge where forms meet, such as a hat brim against a forehead. Keep the rest quiet. Large flat polygons, uniform outlines, a blanket orange tint and airbrushed modeling pull a drawing away from this world.

## People

Draw recognizable human adults with a little observational humor. Give each person a particular way of standing, looking and using their hands. Put the edge in a crooked nose, a pointed elbow, a skeptical brow or a sharp turn of the head. Keep the cheeks and fabric loose enough to feel drawn from life. An elderly merchant watching a balance settle and a botanist peering past her spectacles should read differently even without color.

Use one identifying piece of dress or one tool. Keep a clear margin around headwear, place the face near the upper middle, and leave breathing room around a gesture. Check a portrait in the square council or Codex frame and in the smallest circular roster crop. At that size, the head shape and gesture should survive after individual pen marks disappear. [Leader studies](docs/verification/diplomacy/leader-portraits.jpg) · [Advisor studies](docs/verification/diplomacy/advisor-portraits.jpg)

## Maps and objects

Use the warrior and settler as the drawing reference for all in-game subjects, including vehicles, settlements, vegetation and relief. Block out the silhouette with a few sharp changes of direction. Carry a searching pencil line across a joint or past a corner and leave small gaps in the pigment. Color the shapes by hand with visible strokes or uneven washes. At play size the outline and the colored planes should still read separately. For machinery, start from observed proportions. On a steam engine the long boiler, low tender and coupled driving wheels establish its identity. Give the cab roof and footplate a few crisp pencil corners. Let the direction of a sparse brushstroke describe iron or timber.

Use the same ink and pigment in terrain additions. Carry the local ground color into roots, foundations and contact shadows. Let a few grasses interrupt an object’s lower edge. Keep tile additions in the map’s 2:1 isometric perspective. For transparent sprites, check on two actual terrain colors at play zoom. Reserve borders and frames for interface controls.

## Before generating

Open the menu painting and the asset being replaced, or the nearest shipped asset in the same family. Identify which reference supplies identity, which supplies the drawing style, and the smallest display size. Put those choices in the prompt. Compare the result with its neighbors in the running game before accepting it. Record the prompt and the visual proof with the change. [Generation prompts](docs/audit/artwork-prompts.txt)

## Unit artwork

Use the shipped Ancient warrior and settler as the figure masters. Every unit sprite across all 19 unit types follows these locked-in rules:

- **Silhouettes & proportions:** Tall, lanky, pointy storybook pen-and-wash silhouettes—never stocky or generic RPG miniature proportions. Keep long slender limbs, sharp elbows, and angular clothing hems across foot soldiers, riders, and crews, and carry the same hand into spars, wheel spokes, wings, and armor planes on ships and machines.
- **No facial features:** Unit sprites never draw eyes, noses, or mouths—faces stay blank or obscured under helmet brims, hats, or hoods.
- **Ink & wash:** Loose, airy sunlit sketchbook watercolor washes with delicate sepia nib linework (`#422D1C`), Venetian crimson (`#B53228`) accents, and zero heavy dark comic outlines or micro-greebling.
- **4-direction isometric sheets:** True 4-direction isometric turns (NE/NW back-3/4 views and SE/SW front-3/4 views) packed into clean `256×256` cells (`1024×768` atlases) with `0.0%` white halo, synced to standalone `frames/*.png` and repacked into `armies/atlas.webp` via `apps/web/scripts/pack-armies.py`.

Complete the [artwork acceptance checklist](docs/audit/asset-styling-checklist.md) for each changed family and variant, and retain the per-asset results with the release.

## Menu controls

Use the vellum label for an available tab and the pine-cloth label with ivory lettering for its selected state. Slice the edges so the engraved corners keep their proportions. Use the brass socket and ivory tick for binary choices, the index pointer for disclosure and ordering, and the brass knob for slider handles. Keep labels live, preserve keyboard focus, and check the selected state in the running dialog. [Folio controls and examples](docs/audit/folio-controls.md)

## Three-tier style contract

All visual assets belong to one of three explicit tiers so map figures stay readable at 1× zoom without pulling portraits or interface controls away from the sailing chart.

| Tier | Asset families | Style anchor | Target HSV saturation | Target warmth (`R − B`) | Rules |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **Tier 1 · Sketchbook Folio** | Title, advisors, diplomacy, events, governments, city ledger, worlds, era panoramas | `apps/web/public/assets/title/chart.webp` | `0.35 – 0.50` | `0.16 – 0.35` | Fine breaking sepia pen, bare ivory paper highlights, diluted uneven watercolor washes, zero 3D bevels. |
| **Tier 2 · Map Figures & World** | Units, army portraits, cities, landmarks, improvements, terrain, wildlife | `apps/web/public/assets/units/warrior/` & `settler/` | `0.55 – 0.70` (units) / `0.44 – 0.52` (structures) | `0.30 – 0.45` | Deliberate map-readability boost: firmer sepia contours and warmer colored-pencil washes so silhouettes pop over terrain at 1× zoom. |
| **Tier 3 · Hand-Inked Parchment UI** | Techs, era badges, actions, controls, codex, HUD icons, chrome, folio, app icons | Approved parchment UI medallion anchor + `title/chart.webp` | `0.34 – 0.48` | `0.18 – 0.30` | Warm vellum/parchment fills (`#F4EDDE` / `#E7DAC0`), thin double-penned sepia or matte antique-brass rings (`#6B5335`), flat hand-painted washes. Never use glossy 3D riveted brass, dark carved wood, or glowing FX. |

Use the palette ranges to compare the painted subjects on the proof sheet. The checker averages every pixel with alpha above 24, including bare parchment. With this measurement the sailing chart averages 0.27 saturation and the southeast warrior idle frame averages 0.52. Compare a candidate with its family anchor at play size before changing its pigment.

## Scale-to-detail budget

Always match visual complexity to the asset's **actual on-screen display size**—never pack poster-level micro-detail into icons or small sprites that turn into noisy mud when downscaled.

| Display size on screen | Typical assets | Detail budget |
| :--- | :--- | :--- |
| **Micro (`≤ 64 px`)** | HUD controls, action icons, yield/resource toggles, `advisors/seal`, small tech/era medallions | **1 bold primary silhouette + at most 2–3 secondary shapes.** No micro-ticks, no tiny ornamental flourishes, no dense crosshatching. Every mark must survive downscaling to `32 px`. |
| **Small (`64 – 160 px`)** | Map units, landmarks, improvements, ledger icons, event badges | **Clear iconic silhouette + selective structural pen marks** (hat brim, weapon, roof ridge). Leave at least 40% of interior shapes as quiet open watercolor wash so edges do not buzz at `0.77×–1×` map zoom. |
| **Medium (`160 – 260 px`)** | Advisor/leader portraits, city-ledger project cards, city eras | **Expressive focal subject + 1 identifying prop.** Keep clothing folds and secondary textures loose and uncluttered. |
| **Wide / Hero (`≥ 300 px`)** | Title chart, field guide, era panoramas, world maps | **Full compositional breathing room** with layered washes, horizons, and finer penwork where screen space supports it. |

## Canonical palette and negative prompt

Use these hex anchors as the baseline pigment set across all three tiers:

- **Paper & Vellum:** `#F4EDDE` (bare ivory highlight), `#E7DAC0` (aged folio card), `#D4C3A3` (soft edge shadow wash)
- **Ink & Linework:** `#3B2D22` (primary warm sepia pen), `#5A493A` (secondary graphite/hatch), `#262D2A` (deep charcoal accent for typography and iron)
- **Core Washes:** `#6B8456` (moss), `#5B707B` (slate blue), `#C9A45C` (straw/ochre), `#A94B3A` (faded brick/sail red), `#7C5C42` (raw umber), `#6E5568` (tea-stained plum)

Include this negative guidance in every generation prompt:

> Avoid 3D metallic bevels, riveted brass rings, specular highlights, glossy wax or leather, dark carved wood grain, glowing plasma/lightning/fire effects, thick uniform black comic outlines, cel-shaded orange shadows, airbrushed gradients, over-detailed micro-ornaments on small assets, and white-matte cutout halos.

## Framing, formats and shader masks

- **Format:** Prefer `.webp` (lossless or quality 92 with alpha) for standalone portraits, folio illustrations, and UI assets; keep `.png` only where PixiJS atlas tooling expects it.
- **Background framing:** Advisor portraits, leader portraits, and `city-ledger/projects/` cards sit on a uniform `#F4EDDE` warm parchment square with a quiet 10–15% margin. Map sprites, diplomacy props, governments, and UI medallions use clean transparent alpha (`≤ 2.0%` white edge-halo risk, verified on both `#F4EDDE` parchment and `#FF00FF` magenta).
- **Shader masks:** `apps/web/public/assets/ambient/clouds/atlas.png` and `apps/web/public/assets/ui/chrome/population-inlay.png` are intentional solid silhouette masks tinted or faded at runtime and are exempt from pigment checks.

## Automated art gate and acceptance protocol

Every candidate asset must pass [the Art Acceptance & Anti-AI-ism Protocol](docs/audit/art-acceptance-protocol.md) and:

```bash
python3 apps/web/scripts/check_art.py --path <changed-file-or-dir> --proof /tmp/proof.png --strict
```

The gate enforces alpha halo risk (`≤ 2.0%`), isolated floating specks (`0`), edge-clipping checks, dark-ink density (`≤ 12.0%` on non-mask art), exact duplicate detection, and a 4-panel visual proof sheet (parchment, `#FF00FF` magenta, 1:1 Tier Anchor comparison, and play-scale + grayscale silhouette). See [the Art Unification Action Plan](docs/art-unification-plan.md) for the phased migration roadmap.
