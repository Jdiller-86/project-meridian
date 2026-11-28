# Project Meridian audit · v1.16.1

This audit compares the working game with v1.16.0. The main-menu sailing chart is the visual reference. The inventory covers the game, source art, generated font subsets, desktop launcher, build tools, tests, repository configuration and historical material.

## Inventory

| Ledger | Coverage |
| --- | --- |
| [Game assets](assets.csv) | 665 files with family, format, dimensions or frame count where applicable, byte size, delivery and SHA-256. Includes 650 files under public/assets, two launcher icons, the PWA manifest, three army source paintings and nine bundled font files. |
| [Atlas frames](atlas-frames.csv) | 675 named sprites across 39 manifests, with source texture and bounding rectangle. |
| [Code and project files](source.csv) | 145 files grouped by domain, including 37 test and benchmark files. Text hashes use LF line endings. Includes the design documents and packaging workflows. |
| [Historical material](historical.csv) | 74 verification files and 93 members in the two historical ZIPs. Both archives passed CRC verification. |

The game asset ledger marks what installs offline, what ships as online reference, and what stays in source. Each PNG and WebP was decoded, every GIF frame was read, and every atlas rectangle was checked against the decoded texture. All 28 distinct production CSS file references resolved. The eight music tracks decoded offline. Historical screenshots and archive members have their own ledger so they can be traced separately from current artwork.

## Findings and fixes

| Priority | Finding | Resolution |
| --- | --- | --- |
| P1 | Egypt's starting wonders are stored by name. The Holdings screen looked up a construction ID and tried to read a missing definition. This could break the screen even after another civilization acquired the city. | Holdings recognizes the inherited wonder, displays its illustration and supports older names. Three Codex entries link the wonders with Egypt. A saved-campaign browser regression opens Holdings and verifies that the Hanging Gardens painting loaded. |
| P1 | The loader accepted an invalid era and malformed city holdings. Several accepted values could fail only after the player opened a save or advanced a turn. | The loader validates the era, modules, stored inspiration, city focus, loyalty and holdings before offering the campaign. Legacy optional wonder fields and saved culture at or above an award threshold remain supported. A single counted event now reports simultaneous Great People awards. |
| P1 | A conquered original capital that culturally rejoined its founder remained an ordinary city, affecting capital culture and economic victory eligibility. | The loyalty rule now restores capital status under the same condition used for military recapture. A simulation regression checks ownership and capital status together. |
| P1 | Several Codex and production buttons had different visible and accessible names. City yield icons broke the semantic structure of the definition list. | Voice commands and accessible names now share the visible wording. Yield illustrations sit inside their terms. Checked at both viewport sizes. |
| P2 | The benchmark rejected the correct turn order after an empire was eliminated. | It now independently verifies the next living civilization and the turn increment, in addition to map, garrison and treasury invariants. |
| P2 | All six civilization articles displayed the same generic icon. Founding, gaining and losing a city also used the same art. | The Codex uses the six diplomatic portraits. City transfers use a custom gate and handover of a standard. Founding retains the settler illustration. Defeat now shows a broken wax seal instead of the victory laurels. |
| P2 | The four world previews had blurry boundaries beside the menu painting. | Four replacement watercolor charts give the geography distinct silhouettes at the actual setup size. |
| P2 | Entering the title screen loaded the map renderer. The service worker also installed duplicate UI atlases and archival map art. | The renderer loads when a campaign opens. Reference atlases remain available online. The initial JS entry fell from 700,887 to 295,941 bytes. Offline installation fell from 351 files and 60,086,152 bytes to 324 files and 56,822,387 bytes. |
| P3 | Four code paths independently initialized units and armies. Their health and initial movement could drift. | Starting, trained, barbarian and merged units now share an initializer. The content pack supplies normal and army hit points. |
| P3 | The Codex manufactured articles for missing technologies and guessed which unlocks were buildings. Content tests could miss broken civilization and terrain links. | The Codex follows the actual content definitions. Content tests check unique IDs, starting technologies, resource reveal technologies and valid terrain references. Removed three unused imports. |

## Impeccable assessment after fixes

| Dimension | Score | Basis |
| --- | --- | --- |
| Accessibility | 3/4 | The tested flows pass axe and keyboard regressions. Physical assistive-technology testing remains open. |
| Performance | 3/4 | The title defers map code and the offline installation dropped by 3.26 MB. Offline play still requires a 56.82 MB initial download including recorded music. |
| Theming | 4/4 | The ledger, event illustration, world charts and civilization articles carry the same visual references as the map and diplomacy screen. |
| Responsive design | 4/4 | The screen survey covers phone and desktop. HUD regressions also exercise sizes between 320 × 568 and 1920 × 1080. |
| Implementation integrity | 4/4 | Content definitions resolve across the Codex, every atlas rectangle fits its texture and each in-game article opens offline. |

The visual assessment scores 18/20. The scores are judgments against the tested states. The accessibility and package figures above are measurements.

## Visual language

| Family | What to preserve at play size |
| --- | --- |
| Title, world setup and city panoramas | Warm paper, fine broken sepia contours and translucent blue-green or ochre washes. Keep a few crisp edges at the subject. A player should recognize a Pangaea or an island chain from the coastline alone. |
| Advisors, leaders and event illustrations | Use pose, costume and silhouette to tell people apart. Faces and hands can carry a few darker marks. The event subjects, portraits and signed notices each have a different job. |
| Units, armies, terrain and landmarks | Inspect under fog, in forests and beside a garrison. Preserve the diamond footing and directional silhouettes. Foreign unit nameplates show the owning civilization and its current relationship at map zoom. |
| City ledger, technology medals and controls | Keep small artwork simple enough for a queue row or a research card. Bronze and walnut establish the frame. Cinzel carries names and Source Sans 3 carries reading text and values. Use words as well as color for threats and selections. |

[Accessibility checks](screen-checks.csv) · [Desktop screen survey](desktop.jpg) · [Phone screen survey](phone.jpg) · [Artwork generation prompts](artwork-prompts.txt)

## Verification

- **Source and simulation.** TypeScript build and unused-symbol checks passed. The complete unit suite passed 115 tests. Pure Node simulation tests covered commands, economy, save migration, AI, combat, transport, culture, diplomacy, map generation, victory and elimination. The simulation source scan found no browser or UI framework imports, browser globals, or calls to Math.random. The pnpm dependency audit returned zero known advisories across the workspace.
- **Campaigns.** Fifty six-civilization games ran for 150 turns with 38,744 AI turns and no invariant failures. None reached victory by that cutoff. In a separate 12-seed run capped at 300 turns, every campaign finished between turns 162 and 195. Seven ended in space victories, three economic and two cultural. Independent seeded campaigns exercised all four victory paths in the design target of 120–160 turns. The longer sample shows that the target is not a reliable upper bound for AI-only play on Continents.
- **Interface.** All 59 browser tests passed, and both campaign endings were exercised again after the seal change. The suite exercises founding, saves, city production and workers, diplomacy, war alerts, research and civic choices, input, zoom and map wrapping, audio, and game endings. The accessibility sweep covered 20 surfaces at 1440 × 900 and 390 × 844. After the fixes, axe reported zero WCAG A/AA violations in 40 scans. Impeccable's rendered title and changed-source checks returned zero findings. Its standalone HTML check flagged two images populated when a dialog opens and heading sizes supplied by CSS. Both portraits and the type hierarchy were checked in the running game.
- **Offline delivery.** On an offline reload of the production build, Edge opened all 133 Codex entries, decoded all 127 distinct illustrations and all eight recordings, started a campaign, selected research and production, and reached turn two. There were no page errors or failed requests in that run.
- **Limits.** Automated accessibility checks and viewport emulation cannot establish usability with a physical screen reader, on every touch device or on every GPU. The checked-in surveys show representative game states. They do not enumerate every combination of civilization, tile or animation frame in play.
