# Project Meridian — Integrated Roads, Civ VI Cartography Fog & Complete Custom UI Chrome

The web client loads the map atlases and interface artwork from `apps/web/public/assets/`.

## Included Assets

- `public/assets/cities/` — Packed city atlas with Ancient, Medieval, Industrial, and Modern city frames.
- `public/assets/terrain_connected/fog_cartography/` — 6 borderless feathered Civ VI-style antique parchment map tiles (`fog_0..5.png` + `atlas.json`).
- `public/assets/terrain_connected/roads/` — 8 hand-inked dirt road overlays (`276x138`, edge-overlapping so adjacent road tiles lock seamlessly into connected terrain).
- `public/assets/ui/chrome/` — Custom 9-slice UI chrome:
  - `btn_parchment.png` (standard button & custom dropdown trigger)
  - `btn_gold.png` (primary/highlighted gilded button)
  - `topbar_strip.png` (dark-walnut & brass Top Bar backdrop)
  - `city_ribbon.png` (swallowtail parchment ribbon for on-map city banners)
  - `progress_track.png` & `progress_fill.png` (tech/production/loyalty bars)
- `public/assets/ui/frames/dark_panel.png` (`512x512` dark-walnut & brass 9-slice frame for Unit Bar & Minimap)
- `public/assets/ui/controls/` — 8 utility medallions (`ctrl_close`, `ctrl_save`, `ctrl_load`, `ctrl_new_game`, `ctrl_grid`, `ctrl_audio_on`, `ctrl_audio_mute`, `ctrl_fx`).

## Living-world artwork

- `public/assets/ambient/clouds/atlas.json` (`cloud_shadow_0..2.png`, `512x256` true soft-alpha cool-indigo `#1A2840` watercolor cloud shadows — render at `alpha: 0.20–0.28`, `blendMode: 'multiply'`).
- `public/assets/ambient/wildlife/atlas.json` (`128x128` hand-inked sprites + animations):
  - `bird_hawk_0.png` / `bird_hawk_1.png` (2-frame woodland hawk flock)
  - `bird_gull_0.png` / `bird_gull_1.png` (2-frame coastal seagull flock)
  - `whale_breach.png` & `dolphin_leap.png` (periodic ocean/coast splashes)
  - `trade_cart_ne.png` & `trade_cart_nw.png` (tiny horse-drawn trade wagons gliding along `tile.hasRoad`)
  - `smoke_puff.png` (hand-inked rising city chimney smoke)
