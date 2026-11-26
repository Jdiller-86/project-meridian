# Project Meridian — 4-Era Evolving City Atlas

Unzip into `apps/web/` so all sprites land under `apps/web/public/assets/cities/`.

- `public/assets/cities/atlas.png` + `atlas.json` (`1024x256` PixiJS 8 atlas)
- Frames: `city_era_1.png` (Ancient), `city_era_2.png` (Medieval), `city_era_3.png` (Industrial), `city_era_4.png` (Modern)
- Usage in `IsoMapView.ts`: `citySheet.textures[`city_era_${ownerCiv.era}.png`]`
