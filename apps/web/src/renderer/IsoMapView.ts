import { fogFrame, roadMask, RoadArt } from './cartography.js';
import type { MapViewport } from '../ui/Minimap.js';
import { sheetFor, unitTint } from '../ui/unitArt.js';
import { Atmosphere } from './Atmosphere.js';
import {
  Application,
  Assets,
  Color,
  Container,
  Graphics,
  GraphicsPath,
  Sprite,
  Text,
  type Spritesheet,
  type Texture,
} from 'pixi.js';
import { CIVS_BY_ID, RESOURCES_BY_ID, TERRAIN_BY_ID, UNIT_LIST } from '@meridian/content';
import {
  TILE_H,
  TILE_W,
  tileYields,
  chebyshevDistance,
  findPath,
  getProductionItemCost,
  getReachableTiles,
  getTileIndex,
  getTileVisibility,
  gridToIso,
  isoToGrid,
  previewCombat,
  wrapX,
  type City,
  type CombatPreview,
  type GameState,
  type GridCoord,
  type SimEvent,
  type TerrainType,
  type Unit,
} from '@meridian/sim-core';

const tileEdges = [
  [0, -1, 0, 0, TILE_W / 2, TILE_H / 2],
  [1, 0, TILE_W / 2, TILE_H / 2, 0, TILE_H],
  [0, 1, 0, TILE_H, -TILE_W / 2, TILE_H / 2],
  [-1, 0, -TILE_W / 2, TILE_H / 2, 0, 0],
] as const;

// Bring neighboring watercolor washes to the same average hue while preserving their brushwork.
const groundWash = {
  coast_water: [0xb5dfda, 0x92bcca, 0xffffff],
  grassland: [0xc3dbcb, 0xc4e0d7, 0xffffff],
  plains: [0xf0ecef, 0xfdfff1, 0xfff8e0],
} as const;

const MIN_ZOOM = 0.45;
const MAX_ZOOM = 2.0;

type ScreenPoint = { x: number; y: number };

type FacingDir = 'ne' | 'nw' | 'sw' | 'se';

interface MarchTween {
  unitId: string;
  fromIso: { sx: number; sy: number };
  toIso: { sx: number; sy: number };
  dir: FacingDir;
  startTime: number;
  duration: number;
}

interface SmokeWisp {
  gfx: Graphics;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export interface HoverInfo {
  x: number;
  y: number;
  terrain: TerrainType;
  terrainName: string;
  food: number;
  prod: number;
  trade: number;
  featureText: string | null;
  combatPreview: CombatPreview | null;
}

export interface IsoMapCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onMoveModeChange?: (active: boolean) => void;
  onViewport?: (v: MapViewport) => void;
  onZoomChange?: (zoom: number) => void;
  onSelectUnit?: (unitId: string | null) => void;
  onOpenCity?: (cityId: string) => void;
  onMoveUnit?: (unitId: string, path: GridCoord[]) => void;
  onAttackTile?: (attackerId: string, target: GridCoord) => void;
}

function computeFacing(from: GridCoord, to: GridCoord, mapWidth: number): FacingDir {
  let dx = to.x - from.x;
  if (Math.abs(dx) > mapWidth / 2) {
    dx = dx > 0 ? dx - mapWidth : dx + mapWidth;
  }
  const dy = to.y - from.y;
  const dsx = dx - dy;
  const dsy = dx + dy;
  if (dsx >= 0 && dsy < 0) return 'ne';
  if (dsx < 0 && dsy <= 0) return 'nw';
  if (dsx <= 0 && dsy > 0) return 'sw';
  return 'se';
}

export class IsoMapView {
  private readonly app: Application;
  private state: GameState;
  private readonly world: Container;
  private readonly hoverGraphic: Graphics;
  private readonly rangeGraphic: Graphics;
  private readonly pathGraphic: Graphics;
  private readonly pathLabel: Text;
  private readonly borderGraphic: Graphics;
  private readonly selectionRing: Graphics;
  private readonly yieldGraphic: Graphics;
  private readonly fxContainer: Container;

  private readonly shores = new Graphics();
  private readonly gridOverlay = new Graphics();
  private readonly atmosphere = new Atmosphere();
  private effects = true;
  private readonly attacks = new Map<string, { dir: FacingDir; until: number }>();
  private readonly featureSprites = new Map<string, Sprite>();
  private readonly citySheet: Spritesheet;
  private readonly unitSheets: Record<string, Spritesheet>;

  private readonly tileSprites = new Map<string, Sprite>();
  private readonly fogSprites = new Map<string, Sprite>();
  private readonly roads = new Map<string, Container>();
  private readonly landmarkSprites = new Map<string, Sprite>();
  private readonly cityShadows = new Map<string, Graphics>();
  private readonly citySprites = new Map<string, Sprite>();
  private readonly cityBanners = new Map<string, Container>();
  private readonly cityBannerSig = new Map<string, string>();
  private readonly unitShadows = new Map<string, Graphics>();
  private readonly unitSprites = new Map<string, Sprite>();
  private readonly unitBadges = new Map<string, Text>();

  private readonly visibleUnits: { unit: Unit; sprite: Sprite; sx: number; sy: number }[] = [];
  private readonly unitFacing = new Map<string, FacingDir>();
  private readonly activeTweens = new Map<string, MarchTween>();
  private readonly smokeWisps: SmokeWisp[] = [];
  private smokeTimer = 0;
  private showYields = false;

  private panTarget?: GridCoord;
  private zoom = 1.0;
  private isDragging = false;
  private isRightPreview = false;
  private moveMode = false;
  private hoverKey = '';
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private hoveredRaw: { gx: number; gy: number } | null = null;
  private selectedUnitId: string | null = null;
  private reachable = new Map<
    string,
    { coord: GridCoord; cost: number; isAttackTarget: boolean }
  >();
  private dirty = true;

  private readonly callbacks: IsoMapCallbacks;

  private constructor(
    app: Application,
    state: GameState,
    private readonly groundSheet: Spritesheet,
    private readonly featureSheet: Spritesheet,
    private readonly fogSheet: Spritesheet,
    private readonly roadArt: RoadArt,
    private readonly chrome: Texture[],
    citySheet: Spritesheet,
    private readonly landmarkSheet: Spritesheet,
    private readonly resourceIcons: Spritesheet,
    unitSheets: Record<string, Spritesheet>,
    callbacks: IsoMapCallbacks = {},
  ) {
    this.app = app;
    this.state = state;
    this.citySheet = citySheet;
    this.unitSheets = unitSheets;
    this.callbacks = callbacks;

    this.world = new Container();
    this.world.sortableChildren = true;
    this.app.stage.addChild(this.world);

    this.borderGraphic = new Graphics();
    this.borderGraphic.zIndex = 10000;
    this.world.addChild(this.borderGraphic);
    this.shores.zIndex = -900000;
    this.gridOverlay.zIndex = 10000.5;
    this.gridOverlay.visible = false;
    this.atmosphere.zIndex = 10001.5;
    this.world.addChild(this.shores, this.gridOverlay, this.atmosphere);

    this.yieldGraphic = new Graphics();
    this.yieldGraphic.zIndex = 10001;
    this.world.addChild(this.yieldGraphic);

    this.rangeGraphic = new Graphics();
    this.rangeGraphic.zIndex = 10002;
    this.world.addChild(this.rangeGraphic);

    this.pathGraphic = new Graphics();
    this.pathGraphic.zIndex = 10003;
    this.world.addChild(this.pathGraphic);

    this.pathLabel = new Text({
      text: '',
      style: {
        fontSize: 11,
        fontWeight: 'bold',
        fill: 0xfefae0,
        stroke: { color: 0x14100c, width: 3 },
      },
    });
    this.pathLabel.anchor.set(0.5, 1);
    this.pathLabel.zIndex = 10006;
    this.pathLabel.visible = false;
    this.world.addChild(this.pathLabel);

    this.selectionRing = new Graphics();
    this.selectionRing.zIndex = 10004;
    this.selectionRing.visible = false;
    this.world.addChild(this.selectionRing);

    this.hoverGraphic = new Graphics();

    this.hoverGraphic.visible = false;
    this.world.addChild(this.hoverGraphic);

    this.fxContainer = new Container();
    this.fxContainer.zIndex = 99999;
    this.world.addChild(this.fxContainer);

    this.centerOnHome();
    this.bindInput();

    this.app.ticker.add((ticker) => {
      if (this.panTarget) {
        const { sx, sy } = gridToIso(this.panTarget.x, this.panTarget.y);
        const dx = this.app.screen.width / 2 - sx * this.zoom - this.world.x,
          dy = this.app.screen.height / 2 - (sy + TILE_H / 2) * this.zoom - this.world.y;
        const step = 1 - Math.exp(-ticker.deltaMS / 65);
        if (Math.abs(dx) + Math.abs(dy) < 0.8) this.centerOnCoord(this.panTarget);
        else {
          this.world.x += dx * step;
          this.world.y += dy * step;
          this.dirty = true;
        }
      }
      if (this.dirty) {
        this.dirty = false;
        this.renderVisibleWindow();
      }
      this.updateAmbientAndTweens(ticker.deltaMS);
    });
  }

  static async create(
    container: HTMLElement,
    state: GameState,
    callbacks?: IsoMapCallbacks,
  ): Promise<IsoMapView> {
    const app = new Application();
    await app.init({
      antialias: true,
      backgroundColor: 0xc9b896,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      resizeTo: container,
    });
    container.appendChild(app.canvas);

    const atlas = (path: string) =>
      Assets.load<Spritesheet>({
        src: '/assets/' + path + '/atlas.json',
        data: { cachePrefix: path + '/' },
      });
    const unitIds = [...new Set(UNIT_LIST.map((u) => sheetFor(u.id)))];
    const [ground, features, fog, roads, chrome, cities, landmarks, icons, units] =
      await Promise.all([
        atlas('terrain_connected/ground'),
        atlas('terrain_connected/features'),
        atlas('terrain_connected/fog_cartography'),
        atlas('terrain_connected/roads'),
        Promise.all(
          ['city_ribbon', 'progress_track', 'progress_fill'].map((name) =>
            Assets.load<Texture>('/assets/ui/chrome/' + name + '.png'),
          ),
        ),
        atlas('cities'),
        atlas('landmarks'),
        atlas('ui/icons'),
        Promise.all(unitIds.map(async (id) => [id, await atlas('units/' + id)] as const)),
      ]);
    const sheets = Object.fromEntries(units);
    return new IsoMapView(
      app,
      state,
      ground,
      features,
      fog,
      new RoadArt(roads),
      chrome,
      cities,
      landmarks,
      icons,
      Object.fromEntries(UNIT_LIST.map((u) => [u.id, sheets[sheetFor(u.id)]!])),
      callbacks,
    );
  }

  setState(
    nextState: GameState,
    events: SimEvent[] = [],
    selectedUnitId = this.selectedUnitId,
  ): void {
    const previous = this.state;
    this.state = nextState;
    for (const id of this.unitFacing.keys()) if (!nextState.units[id]) this.unitFacing.delete(id);
    this.hoverKey = '';
    if (
      selectedUnitId &&
      this.state.units[selectedUnitId]?.ownerCivId !== this.state.civs.find((c) => c.isHuman)?.id
    )
      selectedUnitId = null;
    if (this.selectedUnitId !== selectedUnitId) this.setMoveMode(false);
    this.selectedUnitId = selectedUnitId;

    for (const ev of events) {
      const animate = this.effects && !this.reducedMotion.matches;
      if (ev.type === 'UNIT_MOVED') {
        const dir = computeFacing(ev.from, ev.to, this.state.map.width);
        this.unitFacing.set(ev.unitId, dir);
        if (!animate) continue;
        this.activeTweens.set(ev.unitId, {
          unitId: ev.unitId,
          fromIso: gridToIso(
            ev.to.x +
              wrapX(ev.from.x - ev.to.x + this.state.map.width / 2, this.state.map.width) -
              this.state.map.width / 2,
            ev.from.y,
          ),
          toIso: gridToIso(ev.to.x, ev.to.y),
          dir,
          startTime: performance.now(),
          duration: 220,
        });
      } else if (ev.type === 'COMBAT_RESOLVED' && animate) {
        const attacker = previous.units[ev.attackerId];
        if (attacker) {
          const dir = computeFacing(attacker.pos, ev.target, this.state.map.width);
          this.unitFacing.set(attacker.id, dir);
          this.attacks.set(attacker.id, { dir, until: performance.now() + 300 });
          if (ev.defenderId && nextState.units[ev.defenderId]) {
            const defenderDir = computeFacing(ev.target, attacker.pos, this.state.map.width);
            this.attacks.set(ev.defenderId, { dir: defenderDir, until: performance.now() + 300 });
          }
        }
        this.spawnCombatFx(ev.target, ev.attackerWon, ev.withdrew);
      }
    }

    this.refreshReachable();
    this.dirty = true;
  }

  setSelectedUnit(unitId: string | null): void {
    if (this.selectedUnitId === unitId) return;
    this.setMoveMode(false);
    this.selectedUnitId = unitId;
    this.refreshReachable();
    this.dirty = true;
  }

  panToCoord(pos: GridCoord) {
    this.clearHover();
    const center = isoToGrid(
      (this.app.screen.width / 2 - this.world.x) / this.zoom,
      (this.app.screen.height / 2 - this.world.y) / this.zoom,
    );
    const width = this.state.map.width;
    this.panTarget = { x: pos.x + Math.round((center.x - pos.x) / width) * width, y: pos.y };
    if (this.reducedMotion.matches) this.centerOnCoord(this.panTarget);
  }
  centerOnCoord(coord: GridCoord): void {
    this.panTarget = undefined;
    this.clearHover();
    const { sx, sy } = gridToIso(coord.x, coord.y);
    this.world.x = this.app.screen.width / 2 - sx * this.zoom;
    this.world.y = this.app.screen.height / 2 - (sy + TILE_H / 2) * this.zoom;
    this.dirty = true;
  }

  private refreshReachable(): void {
    this.reachable = this.selectedUnitId
      ? getReachableTiles(this.state, this.selectedUnitId)
      : new Map();
  }

  private spawnCombatFx(target: GridCoord, attackerWon: boolean, withdrew?: boolean): void {
    const { sx, sy } = gridToIso(target.x, target.y);
    const cx = sx;
    const cy = sy + TILE_H * 0.45;

    const particles: Array<{ g: Graphics; vx: number; vy: number }> = [];
    const colors = [0xf4d06f, 0xd97736, 0xe6d5b8, 0xc44536];
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 * i) / 8;
      const g = new Graphics();
      g.circle(0, 0, 3.5).fill({ color: colors[i % colors.length]!, alpha: 0.95 });
      g.position.set(cx, cy);
      this.fxContainer.addChild(g);
      particles.push({
        g,
        vx: Math.cos(angle) * 1.4,
        vy: Math.sin(angle) * 0.9 - 0.5,
      });
    }

    const labelText = withdrew ? 'Withdrew' : attackerWon ? 'Victory!' : 'Clash!';
    const dmgLabel = new Text({
      text: labelText,
      style: {
        fontSize: 13,
        fontWeight: 'bold',
        fill: attackerWon ? 0xf7e199 : 0xff8a80,
        stroke: { color: 0x1a120b, width: 3 },
      },
    });
    dmgLabel.anchor.set(0.5);
    dmgLabel.position.set(cx, cy - 12);
    this.fxContainer.addChild(dmgLabel);

    const start = performance.now();
    const tick = () => {
      const elapsed = performance.now() - start;
      if (elapsed >= 600) {
        for (const p of particles) {
          this.fxContainer.removeChild(p.g);
          p.g.destroy();
        }
        this.fxContainer.removeChild(dmgLabel);
        dmgLabel.destroy();
        this.app.ticker.remove(tick);
        return;
      }
      const t = elapsed / 600;
      for (const p of particles) {
        p.g.x += p.vx;
        p.g.y += p.vy;
        p.g.alpha = Math.max(0, 1 - t * 1.3);
      }
      dmgLabel.y = cy - 12 - t * 24;
      dmgLabel.alpha = 1 - t;
    };
    this.app.ticker.add(tick);
  }

  private updateAmbientAndTweens(deltaMS: number): void {
    const now = performance.now();

    // Draw at the visible world copy, including movement across the horizontal seam.
    for (const { unit, sprite, sx, sy } of this.visibleUnits) {
      const tween = this.activeTweens.get(unit.id);
      if (tween) {
        const t = Math.min(1, (now - tween.startTime) / tween.duration);
        const remaining = (1 - t) ** 3;
        sprite.position.set(
          sx + (tween.fromIso.sx - tween.toIso.sx) * remaining,
          sy + TILE_H * 0.62 + (tween.fromIso.sy - tween.toIso.sy) * remaining,
        );
        const frame =
          this.unitSheets[unit.typeId]?.textures[(t < 1 ? 'move_' : 'idle_') + tween.dir + '.png'];
        if (frame && !this.attacks.has(unit.id)) sprite.texture = frame;
      } else if (
        this.effects &&
        !this.reducedMotion.matches &&
        (unit.typeId === 'galley' || unit.typeId === 'caravel')
      ) {
        sprite.y = sy + TILE_H * 0.62 + Math.sin(now * 0.003 + unit.pos.x) * 2.5;
      }
    }
    for (const [id, tween] of this.activeTweens) {
      if (now >= tween.startTime + tween.duration) this.activeTweens.delete(id);
    }
    for (const [id, attack] of this.attacks)
      if (now >= attack.until) {
        this.attacks.delete(id);
        this.dirty = true;
      }
    this.atmosphere.visible = this.effects && !this.reducedMotion.matches;
    const slow = this.app.ticker.elapsedMS > 20;
    if (this.atmosphere.visible)
      this.atmosphere.tick(
        Math.min(500, this.app.ticker.elapsedMS),
        slow,
        -this.world.x / this.zoom,
        -this.world.y / this.zoom,
        this.app.screen.width / this.zoom,
        this.app.screen.height / this.zoom,
      );
    // Pulse selection ring
    if (!this.atmosphere.visible) {
      this.selectionRing.alpha = 1;
      for (const w of this.smokeWisps.splice(0)) w.gfx.destroy();
      return;
    }
    if (this.selectionRing.visible) {
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.005);
      this.selectionRing.alpha = pulse;
    }

    // Subtle chimney smoke wisps above visible cities
    this.smokeTimer += deltaMS;
    if (this.smokeTimer > (slow ? 1600 : 650) && this.smokeWisps.length < (slow ? 3 : 9)) {
      this.smokeTimer = 0;
      for (const [key, citySprite] of this.citySprites) {
        if (!citySprite.visible) continue;
        const wisp = new Graphics();
        wisp.circle(0, 0, 3.2).fill({ color: 0xe6dcc8, alpha: 0.45 });
        wisp.position.set(citySprite.x + 8, citySprite.y - 34);
        this.fxContainer.addChild(wisp);
        this.smokeWisps.push({
          gfx: wisp,
          vx: 0.12 + (key.length % 3) * 0.04,
          vy: -0.35,
          life: 0,
          maxLife: 1800,
        });
        break;
      }
    }

    for (let i = this.smokeWisps.length - 1; i >= 0; i--) {
      const w = this.smokeWisps[i]!;
      w.life += deltaMS;
      if (w.life >= w.maxLife) {
        this.fxContainer.removeChild(w.gfx);
        w.gfx.destroy();
        this.smokeWisps.splice(i, 1);
      } else {
        const p = w.life / w.maxLife;
        w.gfx.x += w.vx;
        w.gfx.y += w.vy;
        w.gfx.scale.set(1 + p * 0.9);
        w.gfx.alpha = 0.45 * (1 - p);
      }
    }
  }

  toggleGrid(): boolean {
    this.gridOverlay.visible = !this.gridOverlay.visible;
    this.dirty = true;
    return this.gridOverlay.visible;
  }
  setEffects(enabled: boolean) {
    this.effects = enabled;
    if (!enabled) {
      this.activeTweens.clear();
      this.attacks.clear();
      this.dirty = true;
    }
  }

  private get humanId() {
    return this.state.civs.find((c) => c.isHuman)!.id;
  }

  centerOnHome(): void {
    const home =
      Object.values(this.state.cities).find((c) => c.ownerCivId === this.humanId && c.isCapital) ??
      Object.values(this.state.cities).find((c) => c.ownerCivId === this.humanId);
    const target = home
      ? home.pos
      : { x: Math.floor(this.state.map.width / 2), y: Math.floor(this.state.map.height / 2) };
    this.centerOnCoord(target);
  }

  toggleMoveMode(): void {
    if (this.selectedUnitId) this.setMoveMode(!this.moveMode);
  }

  private setMoveMode(active: boolean): void {
    this.moveMode = active;
    this.callbacks.onMoveModeChange?.(active);
    this.pathGraphic.clear();
    this.pathLabel.visible = false;
  }

  private zoomBetween(from: ScreenPoint, to: ScreenPoint, factor: number): void {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * factor));
    const ratio = next / this.zoom;
    this.world.x = to.x - (from.x - this.world.x) * ratio;
    this.world.y = to.y - (from.y - this.world.y) * ratio;
    if (next !== this.zoom) {
      this.zoom = next;
      this.world.scale.set(next);
      this.callbacks.onZoomChange?.(next);
    }
    this.dirty = true;
  }

  private bindInput(): void {
    const canvas = this.app.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'World map');
    canvas.setAttribute('aria-describedby', 'map-keys');
    const pointers = new Map<number, ScreenPoint>();
    let tapStart: ScreenPoint | null = null;
    let previewPointer: number | null = null;
    const localPoint = (e: MouseEvent): ScreenPoint => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const distance = (a: ScreenPoint, b: ScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y);
    const midpoint = (a: ScreenPoint, b: ScreenPoint) => ({
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
    });
    const slop = (e: PointerEvent) => (e.pointerType === 'touch' ? 10 : 5);

    const endPreview = () => {
      previewPointer = null;
      this.isRightPreview = false;
      this.pathGraphic.clear();
      this.pathLabel.visible = false;
    };
    const cancelPointer = (e: PointerEvent) => {
      if (previewPointer === e.pointerId) endPreview();
      if (pointers.delete(e.pointerId)) tapStart = null;
      this.isDragging = pointers.size > 0;
      if (!this.isDragging) canvas.style.cursor = 'grab';
    };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointercancel', cancelPointer);
    canvas.addEventListener('lostpointercapture', (e) => {
      if (pointers.has(e.pointerId) || previewPointer === e.pointerId) cancelPointer(e);
    });

    canvas.addEventListener('pointerdown', (e) => {
      this.panTarget = undefined;
      const p = localPoint(e);
      if (e.button === 2 && this.selectedUnitId && !pointers.size) {
        previewPointer = e.pointerId;
        this.isRightPreview = true;
        canvas.setPointerCapture(e.pointerId);
        this.updateHover(p.x, p.y);
      } else if (e.button === 0) {
        if (previewPointer !== null) endPreview();
        pointers.set(e.pointerId, p);
        tapStart = pointers.size === 1 ? p : null;
        canvas.setPointerCapture(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const p = localPoint(e);
      const previous = pointers.get(e.pointerId);
      if (!previous) {
        if (!pointers.size && e.pointerType !== 'touch') this.updateHover(p.x, p.y);
        return;
      }
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
        const oldSpan = distance(previous, other);
        const newSpan = distance(p, other);
        this.zoomBetween(
          midpoint(previous, other),
          midpoint(p, other),
          oldSpan >= 1 && newSpan >= 1 ? newSpan / oldSpan : 1,
        );
      } else if (pointers.size === 1) {
        if (tapStart && distance(tapStart, p) <= slop(e)) return;
        const from = tapStart ?? previous;
        this.world.x += p.x - from.x;
        this.world.y += p.y - from.y;
        this.dirty = true;
      }
      tapStart = null;
      this.isDragging = true;
      canvas.style.cursor = 'grabbing';
    });

    canvas.addEventListener('pointerup', (e) => {
      const p = localPoint(e);
      const overMap = document.elementFromPoint(e.clientX, e.clientY) === canvas;
      if (previewPointer === e.pointerId) {
        endPreview();
        if (overMap && e.button === 2) this.handleMoveOrAttackAt(p.x, p.y);
        return;
      }
      if (!pointers.delete(e.pointerId)) return;
      const tapped = overMap && tapStart && distance(tapStart, p) <= slop(e);
      tapStart = null;
      this.isDragging = pointers.size > 0;
      if (!this.isDragging) canvas.style.cursor = 'grab';
      if (tapped) {
        if (this.moveMode && this.selectedUnitId) {
          this.setMoveMode(false);
          this.handleMoveOrAttackAt(p.x, p.y);
        } else {
          this.handleTileClick(p.x, p.y);
        }
      }
      if (!pointers.size && overMap) this.updateHover(p.x, p.y);
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const mode = e.deltaMode;
        const dx = e.deltaX * (mode === 1 ? 16 : mode === 2 ? canvas.clientWidth : 1);
        const dy = e.deltaY * (mode === 1 ? 16 : mode === 2 ? canvas.clientHeight : 1);
        const p = localPoint(e);
        if (e.ctrlKey || e.metaKey) {
          // Keep a coarse wheel notch from doubling the zoom in one event.
          const zoomDelta = Math.max(-32, Math.min(32, dy));
          this.zoomBetween(p, p, Math.exp(-zoomDelta * 0.008));
        } else {
          this.world.x -= dx;
          this.world.y -= dy;
          this.dirty = true;
        }
        this.updateHover(p.x, p.y);
      },
      { passive: false },
    );

    window.addEventListener('blur', () => {
      endPreview();
      pointers.clear();
      tapStart = null;
      this.isDragging = false;
      canvas.style.cursor = 'grab';
    });
    window.addEventListener('keydown', (e) => {
      if (
        e.defaultPrevented ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input, select, textarea, [contenteditable]'))
      )
        return;
      if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        document.getElementById('btn-grid')!.click();
        return;
      }
      if (
        canvas === document.activeElement &&
        (e.key.startsWith('Arrow') || e.key === 'Enter' || e.key === ' ')
      ) {
        e.preventDefault();
        const x = this.app.screen.width / 2,
          y = this.app.screen.height / 2;
        const tile = isoToGrid((x - this.world.x) / this.zoom, (y - this.world.y) / this.zoom);
        if (e.key === 'ArrowLeft') tile.x--;
        if (e.key === 'ArrowRight') tile.x++;
        if (e.key === 'ArrowUp') tile.y--;
        if (e.key === 'ArrowDown') tile.y++;
        tile.y = Math.max(0, Math.min(tile.y, this.state.map.height - 1));
        this.centerOnCoord(tile);
        this.updateHover(x, y);
        if (e.key === 'Enter' || e.key === ' ') {
          if (this.moveMode) {
            this.setMoveMode(false);
            this.handleMoveOrAttackAt(x, y);
          } else this.handleTileClick(x, y);
        }
        const readout = document.getElementById('map-position')!;
        readout.textContent = `Tile ${wrapX(tile.x, this.state.map.width)}, ${tile.y}. ${document.getElementById('hud-terrain')!.textContent}`;
        return;
      }
      if (e.key === 'Escape') {
        endPreview();
        this.setMoveMode(false);
        return;
      }
      if ((e.key === 'm' || e.key === 'M') && this.selectedUnitId) {
        this.toggleMoveMode();
        return;
      }
      if (e.key === 'y' || e.key === 'Y') {
        this.showYields = !this.showYields;
        this.dirty = true;
        return;
      }
      const step = 48;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.world.x += step;
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.world.x -= step;
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this.world.y += step;
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') this.world.y -= step;
      else return;
      this.dirty = true;
    });

    window.addEventListener('resize', () => {
      this.dirty = true;
    });
  }

  private handleMoveOrAttackAt(screenX: number, screenY: number): void {
    if (!this.selectedUnitId) return;
    const wx = (screenX - this.world.x) / this.zoom;
    const wy = (screenY - this.world.y) / this.zoom;
    const picked = isoToGrid(wx, wy);
    if (picked.y < 0 || picked.y >= this.state.map.height) return;

    const wrappedX = wrapX(picked.x, this.state.map.width);
    const reach = this.reachable.get(`${wrappedX},${picked.y}`);
    if (reach?.isAttackTarget && this.isVisible(wrappedX, picked.y)) {
      const id = this.selectedUnitId,
        target = { x: wrappedX, y: picked.y };
      if (chebyshevDistance(this.state.units[id]!.pos, target, this.state.map.width) > 1) {
        const approach = findPath(this.state, id, target)?.path.slice(0, -1);
        if (!approach?.length) return;
        this.callbacks.onMoveUnit?.(id, approach);
      }
      const unit = this.state.units[id];
      if (
        unit &&
        unit.movesLeft > 0 &&
        chebyshevDistance(unit.pos, target, this.state.map.width) === 1
      )
        this.callbacks.onAttackTile?.(id, target);
      return;
    }

    const pathRes = findPath(this.state, this.selectedUnitId, { x: wrappedX, y: picked.y });
    if (pathRes && pathRes.path.length > 0) {
      this.callbacks.onMoveUnit?.(this.selectedUnitId, pathRes.path);
    }
  }

  private handleTileClick(screenX: number, screenY: number): void {
    const wx = (screenX - this.world.x) / this.zoom;
    const wy = (screenY - this.world.y) / this.zoom;
    const picked = isoToGrid(wx, wy);
    if (picked.y < 0 || picked.y >= this.state.map.height) return;

    const wrappedX = wrapX(picked.x, this.state.map.width);
    const key = `${wrappedX},${picked.y}`;
    const reach = this.reachable.get(key);

    const friendlyUnits = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === this.humanId && u.pos.x === wrappedX && u.pos.y === picked.y,
    );
    if (friendlyUnits.length > 0) {
      const idx = friendlyUnits.findIndex((u) => u.id === this.selectedUnitId);
      const next = friendlyUnits[(idx + 1) % friendlyUnits.length]!;
      this.callbacks.onSelectUnit?.(next.id);
      return;
    }

    const city = Object.values(this.state.cities).find(
      (c) => c.ownerCivId === this.humanId && c.pos.x === wrappedX && c.pos.y === picked.y,
    );
    if (city) {
      this.callbacks.onOpenCity?.(city.id);
      return;
    }

    if (this.selectedUnitId && reach) {
      this.handleMoveOrAttackAt(screenX, screenY);
      return;
    }
    this.callbacks.onSelectUnit?.(null);
  }

  private clearHover() {
    this.hoverKey = '';
    this.hoveredRaw = null;
    this.hoverGraphic.visible = false;
    this.pathGraphic.clear();
    this.pathLabel.visible = false;
    this.app.canvas.style.cursor = this.isDragging ? 'grabbing' : 'grab';
    this.callbacks.onHover?.(null);
  }

  private updateHover(screenX: number, screenY: number): void {
    const wx = (screenX - this.world.x) / this.zoom;
    const wy = (screenY - this.world.y) / this.zoom;
    const picked = isoToGrid(wx, wy);

    const key = [picked.x, picked.y, this.selectedUnitId, this.moveMode, this.isRightPreview].join(
      '/',
    );
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const human = this.state.civs.find((c) => c.isHuman)!;
    if (
      picked.y < 0 ||
      picked.y >= this.state.map.height ||
      getTileVisibility(human, picked.x, picked.y, this.state.map.width) === 'UNEXPLORED'
    ) {
      this.clearHover();
      return;
    }

    this.hoveredRaw = { gx: picked.x, gy: picked.y };
    const wrappedX = wrapX(picked.x, this.state.map.width);
    const tile = this.state.map.tiles[getTileIndex(wrappedX, picked.y, this.state.map.width)]!;
    const terrainDef = TERRAIN_BY_ID[tile.terrain];

    const { sx, sy } = gridToIso(picked.x, picked.y);
    this.hoverGraphic.clear();
    this.hoverGraphic
      .moveTo(sx, sy)
      .lineTo(sx + TILE_W / 2, sy + TILE_H / 2)
      .lineTo(sx, sy + TILE_H)
      .lineTo(sx - TILE_W / 2, sy + TILE_H / 2)
      .closePath()
      .fill({ color: 0xf4d06f, alpha: 0.2 })
      .stroke({ color: 0xf7e199, width: 2.5, alpha: 0.95 });
    this.hoverGraphic.zIndex = (picked.x + picked.y) * 10 + 5;
    this.hoverGraphic.visible = true;

    this.pathGraphic.clear();
    this.pathLabel.visible = false;
    let combatPreview: CombatPreview | null = null;
    let nextCursor = this.isDragging ? 'grabbing' : 'grab';

    const selectedUnit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
    const showPathPreview = Boolean(selectedUnit && (this.isRightPreview || this.moveMode));
    if (selectedUnit && showPathPreview) {
      const reach = this.reachable.get(`${wrappedX},${picked.y}`);
      if (reach?.isAttackTarget && this.isVisible(wrappedX, picked.y)) {
        nextCursor = 'crosshair';
        combatPreview = previewCombat(this.state, selectedUnit.id, { x: wrappedX, y: picked.y });
        const startX =
          picked.x +
          wrapX(selectedUnit.pos.x - picked.x + this.state.map.width / 2, this.state.map.width) -
          this.state.map.width / 2;
        const startIso = gridToIso(startX, selectedUnit.pos.y);
        this.pathGraphic
          .moveTo(startIso.sx, startIso.sy + TILE_H / 2)
          .lineTo(sx, sy + TILE_H / 2)
          .stroke({ color: 0x14100c, width: 5, alpha: 0.85 })
          .moveTo(startIso.sx, startIso.sy + TILE_H / 2)
          .lineTo(sx, sy + TILE_H / 2)
          .stroke({ color: 0xef476f, width: 2.5, alpha: 0.95 });
        this.pathGraphic.circle(sx, sy + TILE_H / 2, 10).stroke({ color: 0xef476f, width: 2.5 });
        this.pathLabel.text = 'ATK';
        this.pathLabel.position.set(sx, sy + 4);
        this.pathLabel.visible = true;
      } else {
        const pathRes = findPath(this.state, selectedUnit.id, { x: wrappedX, y: picked.y });
        if (pathRes && pathRes.path.length > 0) {
          nextCursor = 'pointer';
          const isThisTurn = Boolean(reach);
          const color = isThisTurn ? 0x7ae582 : 0xe0a96d;
          // Draw in the wrapped copy under the cursor, including paths across the map seam.
          let gx = picked.x;
          const points: number[] = [];
          const lastIso = gridToIso(gx, picked.y);
          const route = [selectedUnit.pos, ...pathRes.path];
          for (let i = route.length - 1; i >= 0; i--) {
            const step = route[i]!;
            gx +=
              wrapX(step.x - gx + this.state.map.width / 2, this.state.map.width) -
              this.state.map.width / 2;
            const pt = gridToIso(gx, step.y);
            points.push(pt.sx, pt.sy + TILE_H / 2);
          }
          this.pathGraphic.poly(points, false).stroke({ color: 0x14100c, width: 5, alpha: 0.8 });
          this.pathGraphic.poly(points, false).stroke({ color, width: 2.5, alpha: 0.95 });
          this.pathGraphic
            .circle(lastIso.sx, lastIso.sy + TILE_H / 2, 7)
            .fill({ color, alpha: 0.95 })
            .stroke({ color: 0x14100c, width: 2 });

          this.pathLabel.text = Number(pathRes.totalCost.toFixed(2)) + ' MP';
          this.pathLabel.position.set(lastIso.sx, lastIso.sy + 4);
          this.pathLabel.visible = true;
        }
      }
    } else {
      const hasUnitOrCity =
        Object.values(this.state.units).some(
          (u) => u.ownerCivId === this.humanId && u.pos.x === wrappedX && u.pos.y === picked.y,
        ) ||
        Object.values(this.state.cities).some(
          (c) => c.ownerCivId === this.humanId && c.pos.x === wrappedX && c.pos.y === picked.y,
        );
      if (hasUnitOrCity) nextCursor = 'pointer';
    }
    this.app.canvas.style.cursor = nextCursor;

    const details: string[] = [];
    if (tile.hasBarbarianCamp) details.push('Barbarian Camp');
    if (tile.hasRuins) details.push('Ancient Ruins');
    const resource = this.revealedResource(tile);
    if (resource) details.push(resource.name + (tile.connectedResource ? ' · Connected' : ''));
    if (tile.hasRoad) details.push(tile.hasRailroad ? 'Railroad · ⅓ move' : 'Road · ½ move');
    if (tile.ownerCivId)
      details.push(
        CIVS_BY_ID[this.state.civs.find((c) => c.id === tile.ownerCivId)!.templateId]?.name ??
          'Barbarians',
      );

    const city = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
    const yields = tileYields(tile, human, city?.ownerCivId === human.id ? city : undefined);
    this.callbacks.onHover?.({
      x: wrappedX,
      y: picked.y,
      terrain: tile.terrain,
      terrainName: terrainDef?.name ?? tile.terrain,
      ...yields,
      featureText: details.length > 0 ? details.join(' • ') : null,
      combatPreview,
    });
  }

  private isVisible(x: number, y: number): boolean {
    return (
      getTileVisibility(this.state.civs.find((c) => c.isHuman)!, x, y, this.state.map.width) ===
      'VISIBLE'
    );
  }

  private civColor(owner: string): string {
    const civ = this.state.civs.find((c) => c.id === owner);
    return CIVS_BY_ID[civ?.templateId ?? '']?.color ?? '#a54e39';
  }
  private revealedResource(tile: GameState['map']['tiles'][number]) {
    const def = tile.resource && RESOURCES_BY_ID[tile.resource];
    const tech = def && def.revealTech;
    return def && (!tech || this.state.civs.find((c) => c.isHuman)?.unlockedTechs.includes(tech))
      ? def
      : null;
  }

  private renderVisibleWindow(): void {
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    this.callbacks.onViewport?.({
      left: -this.world.x / this.zoom,
      top: -this.world.y / this.zoom,
      width: w / this.zoom,
      height: h / this.zoom,
    });
    const corners = [
      isoToGrid((0 - this.world.x) / this.zoom, (0 - this.world.y) / this.zoom),
      isoToGrid((w - this.world.x) / this.zoom, (0 - this.world.y) / this.zoom),
      isoToGrid((0 - this.world.x) / this.zoom, (h - this.world.y) / this.zoom),
      isoToGrid((w - this.world.x) / this.zoom, (h - this.world.y) / this.zoom),
    ];

    const minGx = Math.min(...corners.map((c) => c.x)) - 2;
    const maxGx = Math.max(...corners.map((c) => c.x)) + 2;
    const minGy = Math.max(0, Math.min(...corners.map((c) => c.y)) - 2);
    const maxGy = Math.min(this.state.map.height - 1, Math.max(...corners.map((c) => c.y)) + 2);

    const humanCiv = this.state.civs.find((c) => c.isHuman) ?? this.state.civs[0]!;

    const activeTileKeys = new Set<string>();
    const activeRoads = new Set<string>();
    const { tiles, width, height } = this.state.map;
    const knownRoad = (x: number, y: number) => {
      if (y < 0 || y >= height) return false;
      const wx = wrapX(x, width);
      return (
        !!tiles[getTileIndex(wx, y, width)]?.hasRoad &&
        getTileVisibility(humanCiv, wx, y, width) !== 'UNEXPLORED'
      );
    };
    const activeFogKeys = new Set<string>();
    const activePinKeys = new Set<string>();
    const activeCityKeys = new Set<string>();
    const activeUnitKeys = new Set<string>();

    const citiesByCoord = new Map<string, City>();
    for (const city of Object.values(this.state.cities)) {
      citiesByCoord.set(`${city.pos.x},${city.pos.y}`, city);
    }

    const unitsByCoord = new Map<string, Unit[]>();
    for (const unit of Object.values(this.state.units)) {
      if (unit.transportId) continue;
      const k = `${unit.pos.x},${unit.pos.y}`;
      const list = unitsByCoord.get(k) ?? [];
      list.push(unit);
      unitsByCoord.set(k, list);
    }

    this.visibleUnits.length = 0;
    const activeFeatures = new Set<string>();
    this.atmosphere.habitats.length = 0;
    this.atmosphere.water.length = 0;
    this.shores.clear();
    const beach = new GraphicsPath(),
      foam = new GraphicsPath();
    this.gridOverlay.clear();
    this.rangeGraphic.clear();
    this.borderGraphic.clear();
    this.yieldGraphic.clear();
    this.selectionRing.visible = false;

    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wrappedX = wrapX(gx, this.state.map.width);
        const tile = this.state.map.tiles[getTileIndex(wrappedX, gy, this.state.map.width)]!;
        const vis = getTileVisibility(humanCiv, wrappedX, gy, this.state.map.width);
        const { sx, sy } = gridToIso(gx, gy);
        const key = `${gx},${gy}`;
        if (vis === 'UNEXPLORED') {
          activeFogKeys.add(key);
          const texture = this.fogSheet.textures['fog_' + fogFrame(wrappedX, gy) + '.png']!;
          let fog = this.fogSprites.get(key);
          if (!fog) {
            fog = new Sprite(texture);
            fog.anchor.set(0.5);
            fog.width = TILE_W + 6;
            fog.height = TILE_H + 3;
            fog.position.set(sx, sy + TILE_H / 2);
            fog.zIndex = -899999;
            this.fogSprites.set(key, fog);
            this.world.addChild(fog);
          } else fog.texture = texture;
          continue;
        }

        activeTileKeys.add(key);

        const variant = ((Math.imul(wrappedX, 73856093) ^ Math.imul(gy, 19349663)) >>> 0) % 3;
        const water = tile.terrain === 'coast' || tile.terrain === 'ocean';
        const base = water
          ? 'coast_water'
          : ['plains', 'desert', 'tundra'].includes(tile.terrain)
            ? 'plains'
            : 'grassland';
        const texture = this.groundSheet.textures[base + '_' + variant + '.png']!;
        let tileSprite = this.tileSprites.get(key);
        if (!tileSprite) {
          tileSprite = new Sprite(texture);
          tileSprite.anchor.set(0.5);
          this.tileSprites.set(key, tileSprite);
          this.world.addChild(tileSprite);
        }
        tileSprite.texture = texture;
        tileSprite.width = TILE_W + 6;
        tileSprite.height = TILE_H + 3;
        tileSprite.position.set(sx, sy + TILE_H / 2);
        tileSprite.zIndex = -1000000;
        const biomeTint =
          tile.terrain === 'desert'
            ? 0xeccc94
            : tile.terrain === 'tundra'
              ? 0xc3d0dd
              : tile.terrain === 'ocean'
                ? 0x7799b4
                : 0xffffff;
        tileSprite.tint = Color.shared
          .setValue(groundWash[base][variant]!)
          .multiply(biomeTint)
          .multiply(vis === 'EXPLORED' ? 0xc7b99e : 0xffffff)
          .toNumber();
        if (['forest', 'mountain', 'hills'].includes(tile.terrain)) {
          activeFeatures.add(key);
          const tex = this.featureSheet.textures[tile.terrain + '_' + variant + '.png']!;
          let feature = this.featureSprites.get(key);
          if (!feature) {
            feature = new Sprite(tex);
            feature.anchor.set(0.5, 0.86);
            feature.scale.set(0.52);
            this.featureSprites.set(key, feature);
            this.world.addChild(feature);
          }
          feature.texture = tex;
          feature.position.set(sx, sy + TILE_H * 0.85);
          feature.zIndex = (gx + gy) * 10;
          feature.tint = vis === 'EXPLORED' ? 0xc7b99e : 0xffffff;
        }
        if (this.gridOverlay.visible) {
          this.gridOverlay
            .moveTo(sx - TILE_W / 2, sy + TILE_H / 2)
            .lineTo(sx, sy)
            .lineTo(sx + TILE_W / 2, sy + TILE_H / 2);
        }
        if (!water) {
          for (const [dx, dy, x1, y1, x2, y2] of tileEdges) {
            const ny = gy + dy;
            if (ny < 0 || ny >= this.state.map.height) continue;
            const neighbor =
              this.state.map.tiles[getTileIndex(wrappedX + dx, ny, this.state.map.width)]!;
            if (
              !['coast', 'ocean'].includes(neighbor.terrain) ||
              getTileVisibility(humanCiv, neighbor.x, ny, this.state.map.width) === 'UNEXPLORED'
            )
              continue;
            const ax = sx + x1,
              ay = sy + y1,
              bx = sx + x2,
              by = sy + y2;
            const cx = (ax + bx) / 2 + dx * (3 + variant),
              cy = (ay + by) / 2 + dy * (3 + variant);
            beach.moveTo(ax, ay).quadraticCurveTo(cx, cy, bx, by);
            foam.moveTo(ax, ay + 1).quadraticCurveTo(cx, cy + 2, bx, by + 1);
          }
        }
        const px = sx * this.zoom + this.world.x,
          py = (sy + TILE_H / 2) * this.zoom + this.world.y;
        if (vis === 'VISIBLE' && px >= 0 && px < w && py >= 0 && py < h) {
          const point = { x: sx, y: sy + TILE_H / 2 };
          if (water) this.atmosphere.water.push(point);
          if (
            tile.terrain === 'forest' ||
            tile.terrain === 'coast' ||
            citiesByCoord.has(wrappedX + ',' + gy)
          )
            this.atmosphere.habitats.push(point);
        }
        // Cultural territory borders
        if (tile.ownerCivId) {
          const borderColor = this.civColor(tile.ownerCivId);
          this.borderGraphic
            .moveTo(sx, sy)
            .lineTo(sx + TILE_W / 2, sy + TILE_H / 2)
            .lineTo(sx, sy + TILE_H)
            .lineTo(sx - TILE_W / 2, sy + TILE_H / 2)
            .closePath()
            .fill({ color: borderColor, alpha: 0.12 });

          for (const [dx, dy, x1, y1, x2, y2] of tileEdges) {
            const ny = gy + dy;
            const nOwner =
              ny >= 0 && ny < this.state.map.height
                ? this.state.map.tiles[
                    getTileIndex(wrapX(gx + dx, this.state.map.width), ny, this.state.map.width)
                  ]?.ownerCivId
                : null;
            if (nOwner !== tile.ownerCivId) {
              this.borderGraphic
                .moveTo(sx + x1, sy + y1)
                .lineTo(sx + x2, sy + y2)
                .stroke({ color: 0x1e160f, width: 4, alpha: 0.75 });
              this.borderGraphic
                .moveTo(sx + x1, sy + y1)
                .lineTo(sx + x2, sy + y2)
                .stroke({ color: borderColor, width: 2.2, alpha: 0.95 });
            }
          }
        }

        if (tile.hasRoad) {
          const mask = roadMask(wrappedX, gy, knownRoad);
          let diagonals = 0;
          for (const [i, dx, dy] of [
            [1, 1, 1],
            [3, -1, 1],
            [5, -1, -1],
            [7, 1, -1],
          ] as const) {
            if ((tile.roadLinks ?? 0) & (1 << i) && knownRoad(wrappedX + dx, gy + dy))
              diagonals |= 1 << i;
          }
          if (mask || diagonals) {
            activeRoads.add(key);
            const signature = mask + '/' + diagonals;
            let road = this.roads.get(key);
            if (!road || road.label !== signature) {
              road?.destroy({ children: true });
              road = this.roadArt.draw(mask, diagonals, !!((wrappedX + gy) % 2));
              road.label = signature;
              road.position.set(sx, sy + TILE_H / 2);
              road.zIndex = -899998;
              this.roads.set(key, road);
              this.world.addChild(road);
            }
            road.tint = tile.hasRailroad ? 0x9caeb9 : 0xffffff;
            road.alpha = vis === 'EXPLORED' ? 0.74 : 1;
          }
        }

        // Optional tile-yield pips (toggled via Y)
        if (this.showYields) {
          const ownerCity = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
          const td = tileYields(
            tile,
            humanCiv,
            ownerCity?.ownerCivId === humanCiv.id ? ownerCity : undefined,
          );
          if (td) {
            let px = sx - 12;
            const py = sy + TILE_H * 0.76;
            for (let i = 0; i < td.food; i++) {
              this.yieldGraphic.circle(px, py, 3).fill({ color: 0x52b788 });
              px += 7;
            }
            for (let i = 0; i < td.prod; i++) {
              this.yieldGraphic.circle(px, py, 3).fill({ color: 0xd97736 });
              px += 7;
            }
            for (let i = 0; i < td.trade; i++) {
              this.yieldGraphic.circle(px, py, 3).fill({ color: 0xf4d06f });
              px += 7;
            }
          }
        }

        const coordKey = `${wrappedX},${gy}`;
        const reach = this.reachable.get(coordKey);
        if (reach && (!reach.isAttackTarget || vis === 'VISIBLE')) {
          const color = reach.isAttackTarget ? 0xef476f : 0x4cc9f0;
          this.rangeGraphic
            .moveTo(sx, sy)
            .lineTo(sx + TILE_W / 2, sy + TILE_H / 2)
            .lineTo(sx, sy + TILE_H)
            .lineTo(sx - TILE_W / 2, sy + TILE_H / 2)
            .closePath()
            .fill({ color, alpha: 0.22 })
            .stroke({ color, width: 2, alpha: 0.85 });
        }

        const resource = this.revealedResource(tile);
        const landmarks: Texture[] = [];
        if (tile.hasRuins) landmarks.push(this.landmarkSheet.textures['ancient_ruins.png']!);
        if (tile.hasBarbarianCamp)
          landmarks.push(this.landmarkSheet.textures['barbarian_camp.png']!);
        if (resource) {
          const frame = resource.id === 'iron' ? 'iron_mine' : resource.id;
          const fallback =
            resource.category === 'luxury'
              ? 'happiness'
              : resource.category === 'strategic'
                ? 'production'
                : 'food';
          landmarks.push(
            this.landmarkSheet.textures[frame + '.png'] ??
              this.resourceIcons.textures[fallback + '.png']!,
          );
        }
        landmarks.forEach((texture, index) => {
          const spriteKey = key + '/' + index;
          activePinKeys.add(spriteKey);
          let sprite = this.landmarkSprites.get(spriteKey);
          if (!sprite) {
            sprite = new Sprite(texture);
            this.landmarkSprites.set(spriteKey, sprite);
            this.world.addChild(sprite);
          }
          sprite.texture = texture;
          const scene = texture.source === this.landmarkSheet.textureSource;
          const size = scene ? (landmarks.length > 1 ? 48 : 68) : 25;
          sprite.width = sprite.height = size;
          sprite.anchor.set(0.5, scene ? 0.84 : 0.5);
          sprite.position.set(sx + (index - (landmarks.length - 1) / 2) * 32, sy + TILE_H * 0.64);
          sprite.tint = vis === 'EXPLORED' ? 0xb8a68e : 0xffffff;
          sprite.zIndex = (gx + gy) * 10 + 2;
        });

        const city = citiesByCoord.get(coordKey);
        if (city) {
          activeCityKeys.add(key);
          let cShadow = this.cityShadows.get(key);
          if (!cShadow) {
            cShadow = new Graphics();
            cShadow.ellipse(0, 0, 36, 14).fill({ color: 0x14100c, alpha: 0.34 });
            this.cityShadows.set(key, cShadow);
            this.world.addChild(cShadow);
          }
          cShadow.position.set(sx, sy + TILE_H * 0.56);
          cShadow.zIndex = (gx + gy) * 10 + 2;

          const era = this.state.civs.find((c) => c.id === city.ownerCivId)!.era;
          const cityTexture = this.citySheet.textures['city_era_' + era + '.png']!;
          let citySprite = this.citySprites.get(key);
          if (!citySprite) {
            citySprite = new Sprite(cityTexture);
            citySprite.anchor.set(0.5, 0.94);
            citySprite.scale.set(0.5);
            this.citySprites.set(key, citySprite);
            this.world.addChild(citySprite);
          }
          citySprite.texture = cityTexture;
          citySprite.position.set(sx, sy + TILE_H * 0.96);
          citySprite.zIndex = (gx + gy) * 10 + 3;

          const activeItem = city.productionQueue[0];
          const sig = `${city.ownerCivId}:${city.loyalty}:${city.loyaltyLoss}:${city.name}:${city.population}:${city.productionProgress}:${activeItem?.id ?? ''}`;
          let banner = this.cityBanners.get(key);
          if (banner && this.cityBannerSig.get(key) !== sig) {
            this.world.removeChild(banner);
            banner.destroy({ children: true });
            this.cityBanners.delete(key);
            banner = undefined;
          }
          if (!banner) {
            this.cityBannerSig.set(key, sig);
            banner = new Container();
            const ribbon = new Sprite(this.chrome[0]!);
            ribbon.anchor.set(0.5);
            ribbon.width = 134;
            ribbon.height = 33;
            banner.addChild(ribbon);
            const bg = new Graphics();
            bg.roundRect(-45, -9, 18, 16, 4).fill({ color: this.civColor(city.ownerCivId) });
            banner.addChild(bg);
            if (city.loyalty < 100 && city.loyaltyLoss) {
              const warning = new Text({
                text: 'Loyalty falling · ' + Math.ceil(city.loyalty / city.loyaltyLoss) + ' turns',
                style: {
                  fontSize: 11,
                  fill: 0xffe2a9,
                  fontWeight: 'bold',
                  stroke: { color: 0x422018, width: 3 },
                },
              });
              warning.anchor.set(0.5, 0);
              warning.position.set(0, 19);
              banner.addChild(warning);
            }

            const popTxt = new Text({
              text: String(city.population),
              style: { fontSize: 10, fill: 0xfefae0, fontWeight: 'bold' },
            });
            popTxt.anchor.set(0.5);
            popTxt.position.set(-36, -1);
            banner.addChild(popTxt);

            const nameTxt = new Text({
              text: city.name,
              style: { fontSize: 11, fill: 0x241a10, fontWeight: 'bold' },
            });
            nameTxt.anchor.set(0, 0.5);
            nameTxt.position.set(-22, -1);
            banner.addChild(nameTxt);

            const activeItem = city.productionQueue[0];
            const cost = activeItem
              ? getProductionItemCost(
                  activeItem.kind,
                  activeItem.id,
                  this.state.civs.find((c) => c.id === city.ownerCivId),
                )
              : 1;
            const pct = Math.min(1, city.productionProgress / Math.max(1, cost));
            if (activeItem) {
              for (const [texture, width] of [
                [this.chrome[1]!, 88],
                [this.chrome[2]!, 88 * pct],
              ] as const) {
                if (!width) continue;
                const bar = new Sprite(texture);
                bar.position.set(-44, 12);
                bar.width = width;
                bar.height = 5;
                banner.addChild(bar);
              }
            }

            this.cityBanners.set(key, banner);
            this.world.addChild(banner);
          }
          banner.position.set(sx, sy + TILE_H + 8);
          banner.zIndex = 20000;
        }

        const unitsHere = (unitsByCoord.get(coordKey) ?? []).filter(
          (u) => u.ownerCivId === humanCiv.id || vis === 'VISIBLE',
        );
        if (unitsHere.length > 0) {
          const topUnit = unitsHere.find((u) => u.id === this.selectedUnitId) ?? unitsHere[0]!;
          activeUnitKeys.add(key);

          let uShadow = this.unitShadows.get(key);
          if (!uShadow) {
            uShadow = new Graphics();
            uShadow.ellipse(0, 0, 16, 7).fill({ color: 0x14100c, alpha: 0.34 });
            this.unitShadows.set(key, uShadow);
            this.world.addChild(uShadow);
          }
          uShadow.position.set(sx, sy + TILE_H * 0.62);
          uShadow
            .clear()
            .ellipse(0, 0, 16, 7)
            .fill({ color: 0x14100c, alpha: 0.34 })
            .stroke({ color: this.civColor(topUnit.ownerCivId), width: 2.4 });
          uShadow.zIndex = (gx + gy) * 10 + 3;

          if (topUnit.id === this.selectedUnitId) {
            this.selectionRing.clear();
            this.selectionRing
              .ellipse(sx, sy + TILE_H * 0.62, 24, 11)
              .stroke({ color: 0xf4d06f, width: 2.5 });
            this.selectionRing.zIndex = (gx + gy) * 10 + 3;
            this.selectionRing.visible = true;
          }

          const dir = this.unitFacing.get(topUnit.id) ?? 'se';
          const sheet = this.unitSheets[topUnit.typeId] ?? this.unitSheets['warrior']!;
          const attack = this.attacks.get(topUnit.id);
          const tex =
            (attack && sheet.textures['attack_' + attack.dir + '.png']) ??
            sheet.textures[`idle_${dir}.png`] ??
            sheet.textures['idle_se.png'] ??
            Object.values(sheet.textures)[0]!;
          let unitSprite = this.unitSprites.get(key);
          if (!unitSprite) {
            unitSprite = new Sprite(tex);
            unitSprite.anchor.set(0.5, 0.9);
            unitSprite.scale.set(0.52);
            this.unitSprites.set(key, unitSprite);
            this.world.addChild(unitSprite);
          } else {
            unitSprite.texture = tex;
          }
          this.visibleUnits.push({ unit: topUnit, sprite: unitSprite, sx, sy });
          unitSprite.tint =
            topUnit.ownerCivId === 'civ_barbarians' ? 0xff9b9b : unitTint(topUnit.typeId);
          if (!this.activeTweens.has(topUnit.id)) {
            unitSprite.position.set(sx, sy + TILE_H * 0.62);
          }
          unitSprite.zIndex = (gx + gy) * 10 + 4;

          const badgeText = `${topUnit.isArmy ? '★ARMY ' : ''}${unitsHere.length > 1 ? `x${unitsHere.length} ` : ''}${topUnit.hp}/${topUnit.maxHp}`;
          let uBadge = this.unitBadges.get(key);
          if (!uBadge) {
            uBadge = new Text({
              text: badgeText,
              style: {
                fontSize: 10,
                fill: 0xfefae0,
                fontWeight: 'bold',
                stroke: { color: 0x1a120b, width: 3 },
              },
            });
            uBadge.anchor.set(0.5, 1);
            this.unitBadges.set(key, uBadge);
            this.world.addChild(uBadge);
          } else {
            uBadge.text = badgeText;
          }
          uBadge.position.set(sx, sy + 6);
          uBadge.zIndex = (gx + gy) * 10 + 7;
        }
      }
    }

    this.shores.path(beach).stroke({ color: 0xc69f67, width: 4, alpha: 0.65 });
    this.shores.path(foam).stroke({ color: 0xf8e9be, width: 1.6, alpha: 0.85 });
    const cleanup = <T extends { destroy: () => void }>(
      map: Map<string, T>,
      active: Set<string>,
    ) => {
      for (const [k, obj] of map) {
        if (!active.has(k)) {
          this.world.removeChild(obj as unknown as Sprite);
          if (obj instanceof Container) obj.destroy({ children: true });
          else obj.destroy();
          map.delete(k);
        }
      }
    };

    if (this.gridOverlay.visible)
      this.gridOverlay.stroke({ color: 0x463322, width: 1, alpha: 0.24 });
    cleanup(this.featureSprites, activeFeatures);
    cleanup(this.tileSprites, activeTileKeys);
    cleanup(this.fogSprites, activeFogKeys);
    cleanup(this.roads, activeRoads);
    cleanup(this.landmarkSprites, activePinKeys);
    cleanup(this.cityShadows, activeCityKeys);
    cleanup(this.citySprites, activeCityKeys);
    cleanup(this.cityBanners, activeCityKeys);
    for (const key of this.cityBannerSig.keys())
      if (!activeCityKeys.has(key)) this.cityBannerSig.delete(key);
    cleanup(this.unitShadows, activeUnitKeys);
    cleanup(this.unitSprites, activeUnitKeys);
    cleanup(this.unitBadges, activeUnitKeys);

    if (this.hoveredRaw) {
      this.hoverGraphic.zIndex = (this.hoveredRaw.gx + this.hoveredRaw.gy) * 10 + 5;
    }
  }
}
