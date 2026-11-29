import { CIVS_BY_ID } from '@meridian/content';
import {
  getTileVisibility,
  knowsCity,
  gridToIso,
  wrapX,
  TILE_H,
  TILE_W,
  type GameState,
  type GridCoord,
  type TerrainType,
} from '@meridian/sim-core';

export interface MapViewport {
  left: number;
  top: number;
  width: number;
  height: number;
}
const colors: Record<TerrainType, string> = {
  grassland: '#9aa965',
  plains: '#d5b879',
  forest: '#697946',
  hills: '#a28a56',
  mountain: '#81766a',
  desert: '#e2c183',
  tundra: '#b3b6aa',
  coast: '#76aca9',
  ocean: '#406b7b',
};

export class Minimap {
  private canvas = document.querySelector<HTMLCanvasElement>('#minimap')!;
  private base = document.createElement('canvas');
  private state?: GameState;
  private viewport?: MapViewport;
  private scale = 1;
  private offset = { x: 0, y: 0 };
  private readonly frame: HTMLDetailsElement;
  private dragRect: DOMRect | null = null;
  private lastViewport: MapViewport | null = null;

  constructor(private readonly pan: (pos: GridCoord) => void) {
    this.base.width = this.canvas.width;
    this.base.height = this.canvas.height;
    const frame = (this.frame = this.canvas.closest('details')!);
    const compact = matchMedia('(max-width:650px),(max-height:480px)');
    frame.open = !compact.matches;
    compact.addEventListener('change', () => {
      frame.open = !compact.matches;
    });
    frame.addEventListener('toggle', () => {
      if (frame.open && this.state && this.viewport) {
        this.lastViewport = null;
        this.draw(this.state, this.viewport);
      }
    });
    const point = (e: PointerEvent) => {
      const rect = this.dragRect ?? this.canvas.getBoundingClientRect();
      const sx =
        (((e.clientX - rect.left) * this.canvas.width) / rect.width - this.offset.x) / this.scale;
      const sy =
        (((e.clientY - rect.top) * this.canvas.height) / rect.height - this.offset.y) / this.scale;
      this.go(sx, sy);
    };
    this.canvas.onpointerdown = (e) => {
      if (e.isPrimary && e.button === 0) {
        this.dragRect = this.canvas.getBoundingClientRect();
        this.canvas.setPointerCapture(e.pointerId);
        point(e);
      }
    };
    this.canvas.onpointermove = (e) => {
      if (this.canvas.hasPointerCapture(e.pointerId)) point(e);
    };
    this.canvas.onpointerup = this.canvas.onpointercancel = this.canvas.onlostpointercapture = () => {
      this.dragRect = null;
    };
    this.canvas.onkeydown = (e) => {
      const steps: Record<string, number[]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const d = steps[e.key],
        v = this.viewport;
      if (!d || !v) return;
      e.preventDefault();
      this.go(v.left + v.width / 2 + d[0]! * TILE_W, v.top + v.height / 2 + d[1]! * TILE_H, true);
    };
  }
  private go(sx: number, sy: number, keyboard = false) {
    if (!this.state) return;
    const { width, height } = this.state.map;
    const x = sx / TILE_W + sy / TILE_H - 0.5,
      y = sy / TILE_H - sx / TILE_W - 0.5;
    this.pan({ x: keyboard ? wrapX(x, width) : Math.max(0, Math.min(width - 1, x)), y: Math.max(0, Math.min(height - 1, y)) });
  }
  draw(state: GameState, v: MapViewport) {
    const stateChanged = state !== this.state;
    if (stateChanged) {
      this.lastViewport = null;
      this.state = state;
      const { width, height, tiles } = state.map;
      const { width: w, height: h } = this.base;
      const span = width + height;
      this.scale = Math.min((w - 12) / ((span * TILE_W) / 2), (h - 12) / ((span * TILE_H) / 2));
      this.offset = {
        x: (w - ((span * TILE_W) / 2) * this.scale) / 2 + ((height * TILE_W) / 2) * this.scale,
        y: (h - ((span * TILE_H) / 2) * this.scale) / 2,
      };
      const ctx = this.base.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(
        (this.scale * TILE_W) / 2,
        (this.scale * TILE_H) / 2,
        (-this.scale * TILE_W) / 2,
        (this.scale * TILE_H) / 2,
        this.offset.x,
        this.offset.y,
      );
      const human = state.civs.find((c) => c.isHuman)!;
      const ink = new Map(
        state.civs.map((c) => [c.id, CIVS_BY_ID[c.templateId]?.color ?? '#925f48']),
      );
      for (const t of tiles) {
        const vis = getTileVisibility(human, t.x, t.y, width);
        ctx.fillStyle = vis === 'UNEXPLORED' ? '#c9ba98' : colors[t.terrain];
        ctx.fillRect(t.x, t.y, 1.04, 1.04);
        if (vis === 'UNEXPLORED') continue;
        if (t.ownerCivId) {
          ctx.globalAlpha = 0.52;
          ctx.fillStyle = ink.get(t.ownerCivId)!;
          ctx.fillRect(t.x, t.y, 1.02, 1.02);
          ctx.globalAlpha = 1;
        }
        if (vis === 'EXPLORED') {
          ctx.fillStyle = '#423d3544';
          ctx.fillRect(t.x, t.y, 1.02, 1.02);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const c of Object.values(state.cities)) {
        if (!knowsCity(human, c, width)) continue;
        const { sx, sy } = gridToIso(c.pos.x, c.pos.y);
        ctx.beginPath();
        ctx.arc(
          this.offset.x + sx * this.scale,
          this.offset.y + (sy + TILE_H / 2) * this.scale,
          2.7,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = ink.get(c.ownerCivId)!;
        ctx.fill();
        ctx.strokeStyle = '#fff3ce';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    this.viewport = v;
    if (!this.frame.open) return;
    if (
      !stateChanged &&
      this.lastViewport &&
      Math.abs(this.lastViewport.left - v.left) * this.scale < 0.5 &&
      Math.abs(this.lastViewport.top - v.top) * this.scale < 0.5 &&
      Math.abs(this.lastViewport.width - v.width) * this.scale < 0.5 &&
      Math.abs(this.lastViewport.height - v.height) * this.scale < 0.5
    ) {
      return;
    }
    this.lastViewport = { ...v };
    const ctx = this.canvas.getContext('2d')!,
      s = this.scale;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.base, 0, 0);
    ctx.save();
    const { width, height } = state.map;
    ctx.beginPath();
    for (const [i, p] of [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ].entries()) {
      const { sx, sy } = gridToIso(p[0]!, p[1]!);
      const x = this.offset.x + sx * s,
        y = this.offset.y + sy * s;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.clip();
    const x = this.offset.x + v.left * s,
      y = this.offset.y + v.top * s;
    const firstLap = Math.floor((v.left / TILE_W + v.top / TILE_H) / width);
    const lastLap = Math.floor(((v.left + v.width) / TILE_W + (v.top + v.height) / TILE_H) / width);
    for (let lap = firstLap; lap <= lastLap; lap++) {
      const offset = gridToIso(lap * width, 0);
      const left = x - offset.sx * s, top = y - offset.sy * s;
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#49351e';
      ctx.strokeRect(left, top, v.width * s, v.height * s);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f2cf78';
      ctx.strokeRect(left, top, v.width * s, v.height * s);
    }
    ctx.restore();
  }
}
