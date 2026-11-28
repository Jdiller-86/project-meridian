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

## Unit outline measurements

Run `python apps/web/scripts/unit_ink.py --csv docs/verification/unit-art/outline-checks.csv` from the repository root using Pillow. It checks the individual atlases against their standalone frames and measures each unit pose, each formation pose and each formation portrait. Unit portraits reuse a checked idle frame. The release workflow runs this check before packaging.

The tool scales the painted bounds to 128 pixels on the long axis and uses the 50% alpha contour. It reports mean grayscale brightness of the first painted pixel around the contour and the percentage of the next pixel band darker than 96/255. The first value catches faint or heavy outlines. The second catches ink spreading too far into the fill. Both numbers describe the exported raster, including narrow cloth, spars and equipment.

Across the original warrior and settler poses, rim brightness is about 89–98 and dark inner coverage is 14–30%. The review band allows 84–103 and 12–36% for single units. At equal study width the individual pieces in an army are smaller and silhouettes overlap, so their band is 93–115 and 8–42%. A value outside either band identifies the exact painting for review and makes the command exit unsuccessfully. Passing the command still requires inspecting the drawings and their in-game use.

[Current per-pose results](../verification/unit-art/outline-checks.csv) · [Current roster review](unit-art.md)
