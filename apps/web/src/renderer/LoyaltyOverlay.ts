import { Container, Graphics, Text } from 'pixi.js';
import { gridToIso, TILE_H, type City, type GameState } from '@meridian/sim-core';
import { frontierClaims } from '../ui/loyaltySurvey.js';

export class LoyaltyOverlay extends Container {
  private lastState?: GameState;
  private key = '';
  draw(state: GameState, city: City | undefined, column: number) {
    const key = city ? city.id + '/' + column : '';
    if (this.key === key && (!city || this.lastState === state)) return;
    this.key = key;
    this.lastState = city ? state : undefined;
    for (const item of this.removeChildren()) item.destroy();
    if (!city) return;
    const ink = this.addChild(new Graphics());
    const point = (p: { x: number; y: number }) => {
      const x = p.x + Math.round((column - p.x) / state.map.width) * state.map.width;
      const { sx, sy } = gridToIso(x, p.y);
      return { x: sx, y: sy + TILE_H / 2 };
    };
    for (const g of frontierClaims(state, city)) {
      for (const tile of g.plots) {
        const { x, y } = point(tile);
        const diamond = [x, y - 27, x + 54, y, x, y + 27, x - 54, y];
        ink.poly(diamond).fill({ color: g.color, alpha: 0.2 }).stroke({ color: 0x30291f, width: 4 });
        ink.poly(diamond).stroke({ color: g.color, width: 2 });
        ink.circle(x, y, 10).fill(0xffefc8).stroke({ color: 0x423626, width: 2 });
        const label = this.addChild(
          new Text({
            text: g.mark,
            style: { fontSize: 14, fontFamily: 'Georgia', fontWeight: 'bold', fill: 0x30291e },
            resolution: 2,
          }),
        );
        label.anchor.set(0.5);
        label.position.set(x, y);
      }
      if (!g.source || g.source.id === city.id) continue;
      const a = point(g.source.pos);
      const b = g.plots
        .map(point)
        .sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 30) continue;
      const dx = (b.x - a.x) / length,
        dy = (b.y - a.y) / length;
      const x = b.x - 13 * dx,
        y = b.y - 13 * dy;
      const startX = a.x + 14 * dx,
        startY = a.y + 14 * dy;
      ink.moveTo(startX, startY).lineTo(x, y).stroke({ color: 0x332819, width: 5 });
      ink.moveTo(startX, startY).lineTo(x, y).stroke({ color: 0xffe4a4, width: 2 });
      ink
        .poly([
          x,
          y,
          x - 12 * dx + 5 * dy,
          y - 12 * dy - 5 * dx,
          x - 12 * dx - 5 * dy,
          y - 12 * dy + 5 * dx,
        ])
        .fill(0xffe4a4)
        .stroke({ color: 0x332819, width: 1.5 });
    }
  }
}
