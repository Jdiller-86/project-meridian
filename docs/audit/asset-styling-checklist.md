# Artwork acceptance checklist

Complete the applicable rows for **each changed asset family and each visually distinct variant**. Keep the evidence with the change. The numerical outline check is specific to units and armies. Terrain edges, portraits and interface assets still need the visual checks in their intended context.

| Check | How to verify |
| --- | --- |
| Reference and purpose | Open the shipped reference beside the new art. Name the role, era, and smallest place the art appears. Identify the feature players should recognize there. |
| Hand-sketched map art | Compare each in-game subject to the warrior and settler at play size. Identify the sharp turns in its silhouette, a searching or broken pencil edge, and areas where the hand-filled color and pencil line remain distinct. Rework forms that depend on soft volume shading to read. |
| Outer ink | Compare at equal painted height or length on light parchment. Check thin or pointed ends, broad edges and joins. The pen varies in weight, breaks at a highlight, and stays visible around the defining shape. Flag heavy bands, pale fringes and outlines that vanish against the map. |
| Interior marks | Compare their weight with the contour. Reserve the darkest strokes for structural overlaps. Paper and washes should remain visible between marks. |
| Geometry and face | For map figures, compare head, shoulders, elbows, hips, shins and feet with the warrior and settler. Look for a small blank face plane, slim limbs and angular joints. Check riders and crews separately. For objects, look for the same economy in spars, wheels, armor and tools. |
| Machinery | Compare the wheel-to-body ratio, working connections and mass of the load to the period reference. Check which details survive at map zoom. A coupling rod or tender opening can carry the identity with a few strokes. |
| Pigment and values | Compare the dominant wash, darkest ink and lightest paper against both references. Distinct uniforms and materials may have different hues. Compare in grayscale as well as color to catch a weak silhouette or over-dark fill. |
| Era and role | Cover the label. Check that equipment, headwear, negative space and gesture distinguish neighboring roles and eras. |
| Poses and facings | Read every action across all headings. Check the same figure's scale, ground contact, margins, outline and equipment reach. Look for outline flicker or clipping across poses. |
| Game context | Open the exported sprite through the renderer. Compare it on two actual backgrounds at normal zoom and beside surface detail at a smaller zoom. Inspect formations, badges, waterlines, portraits and selected-unit UI wherever the art appears. |
| Evidence and recheck | Record the result for each asset and pose. Correct failures and regenerate the contact sheets and measurements from the shipped files before publishing. |

## Cultural government emblems

Compared all three 320 × 320 transparent WebPs with the sailing chart and the twelve shipped emblems. In Chrome, each 46 px choice sat beside its era’s three other governments and opened the matching Codex illustration. The thin sepia contours and ivory highlights held against both parchment backgrounds. All three passed the strict checker and visual review on the first attempt, including magenta edges, grayscale and 64, 48 and 32 px silhouettes. Each had 0.0% halo, zero specks and clear margins.

| Emblem and proof | Geometry, line and pigment at play size |
| --- | --- |
| [Medieval · Court of Patrons](../verification/government/proof-court_of_patrons.png) | Six straight strings join the crossbar and bridge. Fine lines leave the lyre open. The laurel and brick ribbon meet the right arm. Dark ink 0.6%. |
| [Industrial · Constitutional Monarchy](../verification/government/proof-constitutional_monarchy.png) | The crown rests on a closed book. The pale page block and blue bookmark separate the oxblood binding from the crown and distinguish it from Monarchy’s mantle. Dark ink 0.0%. |
| [Modern · Cultural Commonwealth](../verification/government/proof-cultural_commonwealth.png) | The round and flat brushes have continuous shafts and distinct tips. The palette notch and three separate washes remain legible in grayscale. Dark ink 0.0%. |

## Unit outline measurements

Run `python apps/web/scripts/unit_ink.py --csv docs/verification/unit-art/outline-checks.csv` from the repository root using Pillow. It checks the individual atlases against their standalone frames and measures each unit pose, each formation pose and each formation portrait. Unit portraits reuse a checked idle frame. The release workflow runs this check before packaging.

The tool scales the painted bounds to 128 pixels on the long axis and uses the 50% alpha contour. It reports mean grayscale brightness of the first painted pixel around the contour and the percentage of the next pixel band darker than 96/255. The first value catches faint or heavy outlines. The second catches ink spreading too far into the fill. Both numbers describe the exported raster, including narrow cloth, spars and equipment.

Across the shipped warrior and settler poses, rim brightness is 140–152 and dark inner coverage is 6.5–16.9%. The review band allows rim brightness of 100–165 and dark inner coverage up to 36% for single units. At equal study width the individual pieces in an army are smaller and silhouettes overlap. The corresponding band for formations and their portraits is 100–148 with dark inner coverage up to 42%. The script reports each painting outside its band for visual review.

[Current per-pose results](../verification/unit-art/outline-checks.csv) · [Current roster review](unit-art.md)

## City projects, opening portraits and production yields

| Asset | Checks at game size |
| --- | --- |
| Broadcast tower | The two dishes distinguish the lattice tower in the build list. The ground and outbuilding end inside the paper margin. |
| Power plant | Twin stacks, coal heap and pylon fit inside the card. There is clear paper beyond the pylon. |
| Aqueduct | The two banks of arches terminate in finished piers. Water stays visible below the lower row. |
| Warrior and settler | Their southeast idle portraits show the shield and club, or flag and hand, in the Codex. The production row and selection panel use the same views. |
| Production yield | A single grey hammerhead and diagonal ochre handle remain distinct among tile yields on grassland and desert. The pale edge stays clean on magenta. |

The revised exports passed the strict image checks. The three project cards and both opening portraits were also opened in the game’s Codex, and the hammer was checked with tile yields enabled. [Four-panel proofs](../verification/art-audit/project-and-portrait-proofs.webp)

## High Council portraits · v2.0.2

The sailing chart set the paper light, broken sepia contours and washed color. All five opaque 512 px squares use the same ivory margin. Each export passed its individual strict four-panel check. The visual review covered facial and hand anatomy, contact with props, grayscale silhouettes and small circular crops. The council checks opened all five offices on phone and desktop.

| Office | Identifying shape and gesture |
| --- | --- |
| Military | A soft brick-red cap and square jaw rise above the shield. The captain braces it against her shoulder. |
| Science | The naturalist bends a high forehead and round spectacles toward one fern. Clear paper separates the outer leaflets from the edge. |
| Trade | A folded ochre headwrap balances the raised arm on the opposite side. The two loaded pans hang from the beam. |
| Foreign | A sweep of plum collar leads up to the envoy's silver hair. The hand offers a plain letter with a red seal. |
| Attitude | The listener tilts her head toward her cupped hand. The dark braid frames her cheek and a pale sleeve separates the hand from the shawl. |

[Portrait study](../verification/diplomacy/advisor-portraits.jpg) · [Five four-panel proofs and 22 px circular crops](../verification/advisor-portraits/council-proofs.webp) · [Phone council](../verification/advisor-portraits/council-390.jpg) · [Desktop council](../verification/advisor-portraits/council-1280.jpg)

## README header banner · v2.0.8

Replaced the retired dark-green 3D-brass nameplate (`docs/readme-header.png`, previously `78.3%` dark ink) with a Tier 1 pen-and-watercolor folio cartouche anchored directly to `apps/web/public/assets/title/chart.webp`. The `1536×362` RGBA export pairs a hand-inked compass rose, red-sailed boat, and headland watchtower vignettes with live `Cinzel Variable` (`#2c3934`) lettering on warm ivory paper (`#F4EDDE`). It passed `check_art.py --strict` with `0` flags (`Ink=2.4%`, `Halo=0.0%`, zero specks, clean transparent border margin) and cleared the 4-panel proof inspection on parchment, `#FF00FF` magenta, 1:1 anchor comparison, and grayscale. [Four-panel proof](../verification/art-audit/readme-header-proof.webp)

## Industrial Troopship

| Check | Observed result |
| --- | --- |
| Reference, role and era | Compared the sailing chart, warrior and settler ink, Caravel sails and Cruiser profile. The transport has a high moss hull, long ivory deckhouse, two cargo masts and one ochre funnel. Its broadside carries a short row of portholes. |
| Ink, pigment and geometry | Sepia edges distinguish the masts from their cables. The hull and deckhouse carry broad washes. The aft boom pivots at its mast with a cable returning to the masthead. At 48 px the high deckhouse still reads in grayscale. |
| Poses and cutout | Reviewed all twelve facings. The stern flag lifts underway and the boom projects beyond the hull during unloading. All share the Cruiser waterline and margins. Attempt one had an isolated speck. Attempt two passed the strict cutout and outline checks, including the formation portrait. |
| Game context | Inspected the single ship and three-ship formation on coast and ocean at 100% and 77% zoom beside the Caravel and Cruiser. The hulls meet the water, and the flagship pennant remains visible below the army label. |

[Four-panel proof](../verification/unit-art/troopship-proof.png) · [In-game water comparison](../verification/unit-art/troopship-on-water.webp) · [Per-pose measurements](../verification/unit-art/outline-checks.csv)

## Economic Victory & World Bank Branch Icons · v2.7.0

Generated six Tier 3 Hand-Inked Parchment UI assets (`256×256` RGBA with `12%` transparent margins) anchored to `apps/web/public/assets/title/chart.webp`, `ui/chrome/city-seal.png`, and `ui/folio/checked.webp`, plus reviewed the existing `city-ledger/projects/world_bank.webp` wonder portrait. Every asset passed `python apps/web/scripts/check_art.py --strict` with `Flagged assets: 0`, `Halo=0.0%`, zero specks, zero edge clipping, and cleared 4-panel visual proof inspection on parchment, `#FF00FF` magenta, 1:1 Tier Anchor comparison, and 64/48/32 px grayscale.

| Asset | Status | Geometry, line and pigment at play size |
| --- | --- | --- |
| `apps/web/public/assets/ui/chrome/branch-marker.png` | **PASS** | Clean `#FF00FF` cutout (`Halo=0.0%`, zero specks/clipping), matches Tier Anchor ochre ring and sepia pen-and-wash hand, with clear 3-column bank pediment silhouette in grayscale and down to 32 px; tinted by owner civ color on host capitals. |
| `apps/web/public/assets/ui/folio/standing.webp` | **PASS** | Crisp alpha around thin scale chains (`Halo=0.0%`), sepia pen-and-wash brass scales on a sage ledger with coin, holding clean grayscale separation at 64/48/32 px. |
| `apps/web/public/assets/ui/folio/branch-open.webp` | **PASS** | Zero halo/specks/clipping on `#FF00FF`, cohesive sepia-inked sage watercolor seal with warm ochre rim and high-contrast ivory bank glyph readable in grayscale down to 32 px. |
| `apps/web/public/assets/ui/folio/branch-opening.webp` | **PASS** | Clean cutout (`Halo=0.0%`), hand-washed warm ochre seal without 3D bevels or AI-isms, and bold ivory hourglass silhouette with strong grayscale readability at 64/48/32 px. |
| `apps/web/public/assets/ui/folio/branch-delayed.webp` | **PASS** | Clean alpha edge (`Halo=0.0%`), muted slate watercolor seal with double-inked ochre rim and crisp twin ivory pause bars legible in grayscale at 64/48/32 px. |
| `apps/web/public/assets/ui/folio/branch-blocked.webp` | **PASS** | Clean cutout (`Halo=0.0%`), terracotta watercolor seal with bold ivory crossed swords and clear grayscale contrast down to 32 px. |
| `apps/web/public/assets/city-ledger/projects/world_bank.webp` | **PASS** | Existing opaque warm-parchment neoclassical domed bank headquarters with zero gold-hoard or countdown motifs; retained as-is for the chartered World Bank theme. |
