<div align="center">

<img src="docs/readme-header.png" alt="Project Meridian" width="768" />

Found cities, explore uncharted continents, research technologies across four eras, and lead your civilization to victory — in your browser or offline on desktop.

<p>
  <a href="https://project-meridian-11s.pages.dev"><img src="https://img.shields.io/badge/Play_in_Browser-Cloudflare_Pages-2f543b?style=for-the-badge" alt="Play in Browser" /></a>
  &nbsp;
  <a href="https://github.com/Jdiller-86/project-meridian/releases/latest"><img src="https://img.shields.io/badge/Desktop_Release-Download_Latest-9e7430?style=for-the-badge" alt="Desktop Release" /></a>
</p>

</div>

---

## What is Project Meridian?

Project Meridian is a streamlined, classic-feeling 4X strategy game painted in a hand-inked storybook pen-and-wash style and designed to be finished in a sitting or two. Guide your nation from its first Settler in the Ancient Era through the Medieval, Industrial, and Modern eras — trading with neighbors, expanding your borders, and racing rival civilizations to one of four victories:

- **Domination** — Conquer or flip every original capital. Ordinary towns do not block victory.
- **Spaceflight** — Build the Apollo Program and four spaceship modules as late-era research unlocks them, launch from your original capital with Space Flight, and hold it until the ship arrives.
- **Economic** — Amass 11,000 gold and construct the World Bank in your capital.
- **Cultural** — Earn 15 cultural milestones through wonders and Great People, and hold the United Nations.

Play solo across eight difficulty levels and 10 handcrafted scenarios, or play with 2–6 friends via local **Hot Seat** or **Private Online Rooms**.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/readme-map.jpg" alt="World map and HUD" />
    </td>
    <td width="50%">
      <img src="docs/readme-city.jpg" alt="City management screen" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/readme-tech.jpg" alt="Technology tree" />
    </td>
    <td width="50%">
      <img src="docs/readme-victory.jpg" alt="Victory screen" />
    </td>
  </tr>
</table>

---

## Play or Download

Play right away at **[project-meridian-11s.pages.dev](https://project-meridian-11s.pages.dev)**, or grab an offline desktop build (soundtrack included) from the **[latest release](https://github.com/Jdiller-86/project-meridian/releases/latest)**:

| Platform | How to play |
| :--- | :--- |
| **Browser** | Open **[project-meridian-11s.pages.dev](https://project-meridian-11s.pages.dev)** — no install needed. |
| **Windows** | Download the `.exe` from the **[latest release](https://github.com/Jdiller-86/project-meridian/releases/latest)** and run it. |
| **Fedora** | Install the `.rpm` from the **[latest release](https://github.com/Jdiller-86/project-meridian/releases/latest)** and launch **Project Meridian** from Applications. |
| **Other Linux** | Extract the `.tar.gz` from the **[latest release](https://github.com/Jdiller-86/project-meridian/releases/latest)** and run `project-meridian`. |

Choose **First campaign** to start with a Settler and a Warrior. Read the Settler’s site survey and found your capital. Your Warrior can explore on turn one or stay nearby to guard the city. Select a project on the map to see when it will finish. Open **Research** to choose a discovery. The **Full production catalogue** and the full technology tree are available for planning ahead. The optional **Map tour** introduces the controls. Press `F1` or `?` to open the Meridian Codex.

The bottom-right button shows what to do next. Use **Settle capital** to inspect your settler, **Choose research** or **Choose production** to open the relevant panel, and **Give orders** to select the pictured unit. Once your orders are clear, the hourglass reads **End Turn**. The **Orders** count opens the list, where you can also review diplomatic proposals, stalled projects and trade opportunities, or choose **End turn now**. Select **Skip turn** in a unit’s orders to leave it in place until next turn. Press **N** to cycle ready units or **Shift+Enter** to end early. Open **Cities** on the map to find idle workshops, stalled orders and upcoming payoffs. Select an entry to act in that city. From turn two, **Turn report** shows recent events and the projects closest to completion, including when you return to a save. If a rival launches a ship or starts the World Bank, select its deadline on the map to see how to intervene.

Choose **Advisors → Victory counsel** to see which path fits your empire, why it fits, and what you can do this turn. Select the suggested discovery or city project to review it before giving an order. If an enemy cuts a strategic supply, select the affected city to inspect the deposit, contact a supplier, or change its project. A stated war aim can become a peace term. Review the resource commitment or named city before signing. Zoom out for a wider view of known cities, troops, and victory deadlines.

When your empire reaches a major milestone, look for a small mark on **Advisors** or, on a phone, **Turn report**. You can keep giving orders. Open either to read what happened. A rival’s spaceship arrival or World Bank deadline stays on the map while you can still intervene.

Play the [turn-63 Iron Blockade campaign](docs/verification/iron-blockade/README.md) to try a negotiated peace, relieve an occupied mine or change a city’s production.

To try the council in a running campaign, download the turn-80 Rome save and choose **Load game → Import file**. Read the turn report and decide which city needs your attention before ending the turn. [Download the campaign](https://github.com/Jdiller-86/project-meridian/raw/refs/tags/v1.90.0/docs/verification/strategic-council/rome-antium-frontier-turn-80.meridian.json)

---

## Run from Source

```sh
pnpm install
pnpm dev              # Local dev server
pnpm -r test          # Run tests
pnpm -r build         # Production web build
```

For architecture and design notes, see [DESIGN.md](DESIGN.md) and the docs in [`docs/`](docs/).
