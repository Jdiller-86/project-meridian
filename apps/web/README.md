# Project Meridian — Complete Standalone & Connected Terrain Suite

The standalone tile and transition atlases are included under `public/assets/terrain_suite/`. The live campaign uses `src/renderer/TerrainGround.ts` for connected ground and coastlines. The dimensions and placement notes below describe the standalone artwork.

## 1. Standalone Integrated Tiles (`public/assets/terrain_suite/tiles/atlas.json`)
- **27 standalone tiles** (`264x196`, anchor `(0.5, 1.0)` at bottom diamond tip):
  - `grassland_0..2.png`, `plains_0..2.png`, `desert_0..2.png`, `tundra_0..2.png`
  - `forest_0..2.png`, `hills_0..2.png`, `mountain_0..2.png` (features painted directly into matching ground — NO separate feature-plopping!)
  - `coast_0..2.png`, `ocean_0..2.png`
- Scale every tile uniformly to `width = TILE_W + 4` (`132`), `height = Math.round((TILE_W + 4) * (196 / 264))` (`98`), positioned at `(sx, sy + TILE_H + 1)`.
- Sort back-to-front by `(gx + gy) * 10` so tall forest/mountain canopies cleanly overlap northern neighbors.

## 2. Organic Biome & Shoreline Edge Transitions (`public/assets/terrain_suite/transitions/atlas.json`)
- **24 biome edge blends** (`trans_{grassland,plains,desert,tundra,coast,ocean}_{ne,se,sw,nw}.png`) + **4 sandy beach/foam shorelines** (`shore_{ne,se,sw,nw}.png`), all `264x132` (anchor `0.5, 0.5`).
- Biome priority: `ocean (0) < coast (1) < desert (2) < plains (3) < tundra (4) < grassland/forest/hills/mountain (5)`.
- For each tile `(gx, gy)` and each of its 4 edges `(dx, dy, edge)`:
  - If tile is water (`coast`/`ocean`) and neighbor is land -> stamp `shore_${edge}.png` on the water tile.
  - Else if neighbor has higher biome priority -> stamp `trans_${baseBiome(neighbor)}_${edge}.png` on this tile (between base ground and standing units/cities).
