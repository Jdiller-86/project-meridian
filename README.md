<div align="center">

<img src="docs/verification/terrain-suite/start-menu.jpg" alt="Project Meridian — Title screen with watercolor coastal painting and logo" width="840" />

# Project Meridian

**A four-era isometric 4X strategy game rendered in pen-and-watercolor sketchbook art.**

Lead a civilization from the Ancient Era to the Modern Era across hand-painted continents, oceans, and frontiers — in your browser or offline on desktop.

[![Play in Browser](https://img.shields.io/badge/Play_in_Browser-Cloudflare_Pages-2f543b?style=for-the-badge)](https://project-meridian-11s.pages.dev)
[![Latest Release](https://img.shields.io/github/v/release/Jdiller-86/project-meridian?style=for-the-badge&color=9e7430&label=Desktop_Release)](https://github.com/Jdiller-86/project-meridian/releases/latest)

</div>

---

## Gameplay

<table>
  <tr>
    <td width="50%">
      <img src="docs/verification/cartography/map-and-hud.jpg" alt="Isometric campaign map and HUD" />
      <br /><sub><strong>Living Isometric World</strong> — 2:1 diamond square grid, animated coasts, resources, borders, and pinned victory goals.</sub>
    </td>
    <td width="50%">
      <img src="docs/verification/folio-controls/city-1280.webp" alt="City management folio" />
      <br /><sub><strong>City Ledger</strong> — Production queues, rush-buying, citizen plot pinning, tile improvements, earthworks, and garrison management.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/verification/cartography-ui/technology-folio.jpg" alt="Technology tree modal" />
      <br /><sub><strong>Four-Era Tech Tree</strong> — Research insights, prerequisite path highlighting, advisor recommendations, and four government tiers.</sub>
    </td>
    <td width="50%">
      <img src="docs/verification/folio-controls/diplomacy-1280.webp" alt="Diplomacy court screen" />
      <br /><sub><strong>Diplomacy & Espionage</strong> — Resource trade deals, delegations, friendships, alliances, treaty maps, and spy missions.</sub>
    </td>
  </tr>
</table>

---

## Features

- **Four Eras, Four Ways to Win** — Win by completing **any one** victory path before a rival does:
  - **Domination:** Control every city on the map.
  - **Spaceflight:** Build the Apollo Program, research Space Flight, assemble all four ship modules, and survive its flight.
  - **Economic:** Amass 15,000 gold and complete the World Bank in your capital.
  - **Cultural:** Earn 20 cultural milestones (through Great People, wonders, and loyalty flips) and hold the United Nations.
  - Pin any victory path to keep a compact live checklist right on the map.
- **Tactical Field 1UPT + City Garrisons** — Open-field tiles hold one military unit at a time for readable battlefronts and clean laptop play, with **friendly pass-through**, **1-click position swapping** between adjacent ready units, civilian escorts (Settlers and Caravans), multi-unit city garrisons, and **adjacent 3-unit Army formation** (`2.25×` strength).
- **Rich Strategic Systems** — Research insights, four government tiers, caravans that pave permanent roads, player-commissioned coal railways, cultural border pressure & loyalty flipping, war weariness & warmonger diplomacy, obsolete unit phase-out, and an auto-hyperlinked **Meridian Codex** (`F1` or `?`).
- **Scenarios & Solo Play** — Eight difficulty levels (**Settler** to **Deity**), a guided **First Campaign** for newcomers, and **10 handcrafted scenarios** with distinction turn targets.
- **Multiplayer** — Play with 2–6 players via local **Hot Seat** (with covered turn handoffs) or **Private Online Rooms** using a six-character room code.
- **Original Soundtrack** — *Empires Beyond the Horizon* opens the title screen, followed by each civilization's motif and four era recordings bundled for offline play.

### World Types

<table>
  <tr>
    <td align="center" width="25%">
      <img src="apps/web/public/assets/worlds/continents.webp" alt="Continents world map" />
      <br /><strong>Continents</strong>
    </td>
    <td align="center" width="25%">
      <img src="apps/web/public/assets/worlds/pangaea.webp" alt="Pangaea world map" />
      <br /><strong>Pangaea</strong>
    </td>
    <td align="center" width="25%">
      <img src="apps/web/public/assets/worlds/archipelago.webp" alt="Archipelago world map" />
      <br /><strong>Archipelago</strong>
    </td>
    <td align="center" width="25%">
      <img src="apps/web/public/assets/worlds/frontier.webp" alt="Frontier world map" />
      <br /><strong>Frontier</strong>
    </td>
  </tr>
</table>

---

## Play or Download

Play immediately in any modern browser at **[project-meridian-11s.pages.dev](https://project-meridian-11s.pages.dev)**, or download an offline desktop package from the **[latest GitHub release](https://github.com/Jdiller-86/project-meridian/releases/latest)** (`x64` for Intel/AMD, `arm64` for ARM):

| Platform | How to play |
| :--- | :--- |
| **Browser** | Open **[project-meridian-11s.pages.dev](https://project-meridian-11s.pages.dev)** — no install required. |
| **Windows** | Run the downloaded `.exe` (uses installed Edge or Chrome). |
| **Fedora** | Open the `.rpm` in Software, install, and launch **Project Meridian** from Applications. |
| **Other Linux** | Extract the `.tar.gz` and run `project-meridian` (uses installed Chromium, Chrome, or Edge). |

> The desktop build opens fullscreen with the game and soundtrack bundled for offline play. Saves and settings persist locally in the app's profile. Press **Alt+F4** to close the window.

---

## Controls

| Action | Input |
| :--- | :--- |
| **Pan map** | Drag with mouse/touch, or `WASD` / Arrow keys |
| **Zoom** | Mouse wheel, two-finger trackpad scroll, or pinch |
| **Move / Swap / Attack** | Select a unit and click a blue (move), gold (swap), or red (attack) tile — or press `M` |
| **Preview & issue order** | Hold right-click to preview path/odds, release to execute |
| **Toggle tile yields / resources** | `Y` (yields) · `Q` (resource markers) |
| **Open Meridian Codex** | `F1` or `?` (or click any underlined term in-game) |

---

## Development

Project Meridian is a TypeScript `pnpm` monorepo with a deterministic, browser-free simulation engine (`packages/sim-core`), Zod-validated JSON content (`packages/content`), and a PixiJS 8 web/desktop client (`apps/web`).

### Run & verify from source

```sh
pnpm install
pnpm dev                        # Start local dev server
pnpm -r typecheck               # Typecheck all packages
pnpm -r test                    # Run unit & campaign test suites
pnpm -r build                   # Build production web bundle
```

### Simulation benchmarks

```sh
pnpm sim-bench --games 25 --turns 100     # Headless AI-vs-AI invariant & perf benchmark
pnpm sim-bench-human                      # Automated human-player archetype balance suite
```

### Desktop packaging

Build the web bundle with `pnpm -r build`, then run `packaging/desktop/build.sh <version> /tmp/meridian-release` on Linux with Go 1.23+ and `rpmbuild` installed.

### Architecture & design docs

- [DESIGN.md](DESIGN.md) — Visual design guide and pen-and-watercolor art direction
- [docs/01-GDD.md](docs/01-GDD.md) — Game Design Document
- [docs/02-SYSTEMS-MATH.md](docs/02-SYSTEMS-MATH.md) — Combat math, economy, borders/loyalty, and AI utility weights
- [docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md) — Monorepo layout, PixiJS 8 pipeline, and packaging
- [docs/04-IMPLEMENTATION-ROADMAP.md](docs/04-IMPLEMENTATION-ROADMAP.md) — Engineering rules and milestones
