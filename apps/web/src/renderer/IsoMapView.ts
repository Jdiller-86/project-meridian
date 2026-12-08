import { unitPigment } from './unitPigment.js';
import { rivalDeadlines } from '../ui/rivalDeadlines.js';
import { unitArtId } from '../ui/unitArt.js';
import { prefersCanvasMap } from './mapRendererPreference.js';
import { visibleRoadLinks } from './tradeRoutes.js';
import { LoyaltyOverlay } from './LoyaltyOverlay.js';
import { cityOutlook } from '../ui/loyaltySurvey.js';
import { unitAllegiance } from '../ui/unitAllegiance.js';
import { awaitsOrders, oceanResearch, unitStatus } from '../ui/unitSelection.js';
import { siteReasons, suggestedSites } from '../ui/settlementSurvey.js';
import { isNewResource, resourceSummary } from '../ui/resourceGuide.js';
import { roadShoulder, RoadArt, terrainVariants, tileArtHash } from './cartography.js';
import type { MapViewport } from '../ui/Minimap.js';
import { GROUND_SAMPLES, TerrainGround } from './TerrainGround.js';
import { AmbientWorldLayer } from './AmbientWorldLayer.js';
import { WaterSurface } from './WaterSurface.js';
import { TileYieldOverlay } from './TileYieldOverlay.js';
import { sitePigment } from './sitePigment.js';
import { shipWaterline } from './shipWaterline.js';
import { wildlifeByTerrain } from './TerrainWildlife.js';
import { CameraMotion } from './CameraMotion.js';
import {
  Application,
  Assets,
  Color,
  Container,
  Graphics,
  GraphicsPath,
  Matrix,
  NineSliceSprite,
  Sprite,
  TilingSprite,
  Text,
  type Spritesheet,
  type SpritesheetData,
  type SpritesheetFrameData,
  type Texture,
} from 'pixi.js';
import {
  BALANCE,
  CIVS_BY_ID,
  DISCOVERIES,
  IMPROVEMENTS_BY_ID,
  RESOURCES_BY_ID,
  TERRAIN_BY_ID,
  UNITS_BY_ID,
  UNIT_LIST,
} from '@meridian/content';
import {
  TILE_H,
  TILE_W,
  surveySettleSites,
  type SiteSurvey,
  campSettlementChance,
  getAvailableTechs,
  caravanTile,
  caravanService,
  ROAD_DIRECTIONS,
  RIVER_EDGES,
  tileYields,
  chebyshevDistance,
  canEmbark,
  isCoastEmbarked,
  findPath,
  routeTurns,
  roadDirection, roadConnected, depositCopies,
  getProductionItemCost,
  getReachableTiles,
  getMoveGroup,
  getTileIndex,
  getTileVisibility,
  knowsCity,
  gridToIso,
  isoToGrid,
  wrapX,
  previewCombat,
  surpriseWarTarget,
  siteDefense,
  type City,
  type CombatPreview,
  type GameState,
  type GridCoord,
  type ReachableTile,
  type SimEvent,
  type TerrainType,
  type Unit,
} from '@meridian/sim-core';

// The same tile appears one map width farther along the isometric x axis each lap.
const nearestColumn = (x: number, near: number, width: number) => x + Math.round((near - x) / width) * width;
const heavyUnits = new Set(['horseman', 'knight', 'cavalry', 'catapult', 'cannon', 'gatling_gun', 'artillery', 'tank']);
/** Unit nameplates let the map show through until the player points at them or their unit. */
export const LABEL_FADE = {
  /** Whole label at rest, and the paper plate behind its text. */
  rest: 0.8, restPlate: 0.5,
  /** Every unfocused label while the camera pans or zooms, so the moving map stays readable. */
  moving: 0.3,
  /** Milliseconds after the camera stops before labels return, and the ease time constant. */
  settleMs: 220, easeMs: 110,
} as const;
/** Widest ground footprint of a relief painting, as a share of its own diamond (measured from terrain_connected/relief). */
export const RELIEF_FOOTPRINT = 0.95;
/** Pull a relief painting's offset toward the tile centre until its scaled footprint fits inside the tile's diamond. */
export function fitRelief(scale: number, offsetX: number, offsetY: number) {
  const reach = Math.abs(offsetX) / (TILE_W / 2) + Math.abs(offsetY) / (TILE_H / 2);
  const room = Math.max(0, 1 - scale * RELIEF_FOOTPRINT);
  return reach > room ? { x: offsetX * room / reach, y: offsetY * room / reach } : { x: offsetX, y: offsetY };
}
// Place a hillside or stand of trees on the open side of a bend or fork.
const riverBanks = Array.from({length: 16}, (_, edges) => {
  let x = 0, y = 0;
  for (const [dx, dy, bit] of RIVER_EDGES) {
    if (!(edges & bit)) continue;
    x -= dx - dy;
    y -= dx + dy;
  }
  // Opposite exits form a straight reach; use a bank perpendicular to it.
  if (x === 0 && y === 0) return { x: edges & 1 ? -16 : 16, y: -16 };
  return { x: Math.sign(x) * (y ? 16 : 29), y: Math.sign(y) * 16 };
});
interface CityAtlas extends SpritesheetData {
  frames: Record<string, SpritesheetFrameData & { chimney: GridCoord; diamondWidth: number }>;
}
const ruinFrames = ['ancient_ruins', 'ruined_arch', 'fallen_columns'];
// Watercolor paper takes on the local light, especially under trees and water.
const siteLight: Record<TerrainType, number> = {
  grassland: 0xf8f7ed, plains: 0xfff8e8, forest: 0xeff1e1, hills: 0xf8f3e8,
  mountain: 0xf1eee8, desert: 0xfff5e6, tundra: 0xf5f6f5, coast: 0xf0fafb, ocean: 0xebf7fa,
};
function setUnitFrame(sprite: Sprite, texture: Texture, height: number, faceWest = false) {
  sprite.texture = texture;
  sprite.scale.set(height / texture.orig.height);
  if (faceWest) sprite.scale.x *= -1;
}

class UnitFooting extends Container {
  private readonly contact = this.addChild(new Graphics().ellipse(0, 0, 17, 7.5)
    .fill({ color: 0x14100c, alpha: 0.42 }));
  private readonly readyRing = this.addChild(new Graphics()
    .ellipse(0, 0, 23, 10.5)
    .stroke({ color: 0x24170c, width: 3.5, alpha: 0.6 })
    .ellipse(0, 0, 23, 10.5)
    .stroke({ color: 0xffdf78, width: 1.8, alpha: 0.92 }));
  private readonly ink: Sprite;
  private readonly wash: Sprite;

  constructor(tactical: Spritesheet) {
    super();
    this.ink = this.addChild(new Sprite(tactical.textures['unit_ring_ink.png']));
    this.wash = this.addChild(new Sprite(tactical.textures['unit_ring_wash.png']));
    for (const layer of [this.ink, this.wash]) {
      layer.anchor.set(0.5);
      layer.setSize(46, 22);
    }
  }

  setAppearance(active: boolean, naval: boolean, color: string, ready = false) {
    this.contact.visible = !naval;
    this.readyRing.visible = ready && !active;
    this.ink.visible = this.wash.visible = !naval && !active;
    this.wash.tint = color;
  }
}

const tileEdges = [
  [0, -1, 'ne', 0, 0, TILE_W / 2, TILE_H / 2],
  [1, 0, 'se', TILE_W / 2, TILE_H / 2, 0, TILE_H],
  [0, 1, 'sw', 0, TILE_H, -TILE_W / 2, TILE_H / 2],
  [-1, 0, 'nw', -TILE_W / 2, TILE_H / 2, 0, 0],
] as const;

// Short inset corners frame a reachable plot without covering the yields in its center.
const moveCorners = new GraphicsPath()
  .moveTo(-43, -6.5).lineTo(-56, 0).lineTo(-45, 5.5)
  .moveTo(44, -6).lineTo(56, 0).lineTo(43, 6.5);

const isRelief = (terrain: TerrainType) =>
  terrain === 'forest' || terrain === 'hills' || terrain === 'mountain';

type ScreenPoint = { x: number; y: number };
const resourceStampRadius = 13;

type FacingDir = 'ne' | 'nw' | 'sw' | 'se';

interface MarchTween {
  unitId: string;
  fromIso: { sx: number; sy: number };
  toIso: { sx: number; sy: number };
  dir: FacingDir;
  startTime: number;
  duration: number;
  rail?: { legs: { from: number; to: number; heading: number; facing: FacingDir; connected: boolean }[]; startX?: number; startY?: number };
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
  forces: string;
}

export interface CombatReadout {
  surpriseWarOn?: string;
  odds: CombatPreview;
  target: GridCoord;
  context: string;
  inRange: boolean;
}

export type MoveMode = false | 'unit' | 'group' | 'attack';

export interface IsoMapCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onCombat?: (readout: CombatReadout | null, inspecting?: boolean) => void;
  onMoveModeChange?: (mode: MoveMode, hasTargets: boolean) => void;
  onViewport?: (v: MapViewport) => void;
  onZoomChange?: (zoom: number, strategic: boolean) => void;
  onSelectUnit?: (unitId: string | null) => void;
  onRallySelect?: (unitIds: string[]) => void;
  onRally?: (target: GridCoord) => void;
  onCancelRally?: () => void;
  onNextUnit?: () => void;
  onFinishTurn?: () => void;
  onOpenCity?: (cityId: string) => void;
  onMoveUnit?: (unitId: string, path: GridCoord[], moveStack?: boolean, queue?: boolean) => void;
  onAttackTile?: (attackerId: string, target: GridCoord, surpriseWarOn?: string) => void;
  onBoardShip?: (unitId: string, shipId: string) => void;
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
  private readonly textResolution: number;
  private state: GameState;
  private variants: Uint8Array;
  private readonly world: Container;
  private readonly sea = new WaterSurface();
  private readonly actors = new Container();
  private readonly unitLabels = new Container();
  private labelZoom = 0;
  private readonly hoverGraphic: Graphics;
  private readonly pathMarkers = new Container();
  private readonly cloudMask = new Graphics();
  private readonly borderCasing = new Graphics();
  private readonly borderInk = new Graphics();
  private readonly chart: TilingSprite;
  private readonly chartBounds = new Graphics();
  private readonly mapFrame = new Graphics();
  private readonly tileGrid = new Graphics();
  private readonly loyaltyOverlay = new LoyaltyOverlay();
  private loyaltyCityId = '';
  private readonly resourceIcons = new Graphics();
  private readonly resourceStamps: (ScreenPoint & {name: string})[] = [];
  private readonly resourceTip = document.getElementById('resource-tooltip')!;
  private readonly pathGraphic: Graphics;
  private readonly pathLabel: Text;
  private rallyIds = new Set<string>();
  private rallyPicking = false;
  private rallyTarget?: GridCoord;
  private readonly rallyMarker = new Container();
  private readonly rallySeal: Sprite;
  private readonly selectionRing: Sprite;
  private selectionRingScale = 0.63;
  private readonly fxContainer: Container;

  private readonly groundMarks = new Map<string, Graphics>();
  private effects = true;
  private readonly attacks = new Map<string, { dir: FacingDir; until: number }>();
  private readonly reliefSprites = new Map<string, Sprite>();
  private readonly unitSheets: Record<string, Spritesheet>;
  private renderedBounds: { minGx: number; maxGx: number; minGy: number; maxGy: number } | null = null;
  private lossCacheState: GameState | null = null;
  private readonly lossCache = new Map<string, number>();
  private tipWidth = 0;
  private tipHeight = 0;

  // Keep tile vertices in their own batch. Full-map masks and changing overlays
  // must never reuse the buffer that holds the ground diamonds.
  private readonly groundLayer = new Container({ isRenderGroup: true, sortableChildren: true });
  private readonly tileSprites = new Map<string, Sprite>();
  private readonly roadWaterMask = new Sprite();
  private readonly landmarkSprites = new Map<string, Sprite>();
  private readonly citySprites = new Map<string, Sprite>();
  private readonly cityBanners = new Map<string, Container>();
  private readonly cityBannerSig = new Map<string, string>();
  private readonly unitFootings = new Map<string, UnitFooting>();
  private readonly unitShadows = new Map<string, Sprite>();
  private readonly unitSprites = new Map<string, Sprite>();
  private readonly unitBadges = new Map<string, Container>();

  private readonly visibleUnits: {
    unit: Unit;
    garrison?: City;
    shadow: Sprite;
    sprite: Sprite;
    badge: Container;
    badgeOffset: number;
    footing: UnitFooting;
    footX: number;
    footY: number;
    height: number;
  }[] = [];
  private readonly unitFacing = new Map<string, FacingDir>();
  private readonly activeTweens = new Map<string, MarchTween>();

  private readonly camera = new CameraMotion();
  private strategic = false;
  private windowKey = '';
  private hoverPoint?: ScreenPoint;
  private cameraMovedAt = -Infinity;
  private labelFadeAt = 0;
  private get zoom() {
    return this.camera.zoom;
  }
  private isDragging = false;
  private isRightPreview = false;
  private moveMode: MoveMode = false;
  private guideDestination?: GridCoord;
  private hoverKey = '';
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private selectedUnitId: string | null = null;
  private pinnedCombat: CombatReadout | null = null;
  private reachable = new Map<string, ReachableTile>();
  /** Suggested city sites for the selected settler, keyed by tile, with their rank. */
  private settleSites = new Map<string, {site: SiteSurvey; rank: number}>();
  private siteSuggestions = true;
  private dirty = true;

  private readonly callbacks: IsoMapCallbacks;

  private constructor(
    app: Application,
    state: GameState,
    private readonly ground: TerrainGround,
    private readonly features: Spritesheet,
    parchment: Texture,
    private readonly tactical: Spritesheet,
    private readonly territoryRule: Texture,
    private readonly roadArt: RoadArt,
    private readonly yields: TileYieldOverlay,
    private readonly resourceSheet: Spritesheet,
    private readonly chrome: Texture[],
    private readonly atmosphere: AmbientWorldLayer,
    private readonly citySheet: Spritesheet<CityAtlas>,
    private readonly siteTextures: Record<string, Texture>,
    private readonly caravanTextures: Record<string, Texture>,
    private readonly armySheet: Spritesheet,
    unitSheets: Record<string, Spritesheet>,
    callbacks: IsoMapCallbacks = {},
  ) {
    this.app = app;
    this.textResolution = Math.min(3, Math.max(2, Math.ceil(app.renderer.resolution * 1.5)));
    this.state = state;
    this.variants = terrainVariants(state);
    this.unitSheets = unitSheets;
    this.callbacks = callbacks;

    this.world = new Container({ isRenderGroup: true });
    this.world.sortableChildren = true;
    this.app.stage.addChild(this.world);
    this.groundLayer.zIndex = -1000000;
    this.world.addChild(this.groundLayer);

    this.atmosphere.zIndex = 15000;
    this.atmosphere.birdLayer.zIndex = 17000;
    // Political lines are map annotations. Terrain silhouettes and moving
    // shadows must never erase a stretch of the frontier.
    this.borderCasing.zIndex = 11000;
    this.borderInk.zIndex = 11001;
    // The frontier stays legible over foliage and passes behind the people and buildings on it.
    this.actors.sortableChildren = true;
    this.actors.zIndex = 12000;
    this.world.addChild(this.borderCasing, this.borderInk, this.actors);
    this.tileGrid.zIndex = 10000;
    this.world.addChild(this.tileGrid);
    this.loyaltyOverlay.zIndex=18500;
    this.world.addChild(this.loyaltyOverlay);
    this.unitLabels.zIndex = 100000;
    this.world.addChild(this.unitLabels);
    this.chart = new TilingSprite({ texture: parchment });
    this.chart.zIndex = -2000000;
    this.mapFrame.zIndex = this.chart.zIndex - 1;
    this.world.addChild(
      this.mapFrame,
      this.chartBounds,
      this.chart,
      this.cloudMask,
      this.atmosphere.cloudLayer,
    );
    this.chart.mask = this.chartBounds;
    this.atmosphere.cloudLayer.mask = this.cloudMask;
    this.sea.clip.updateLocalTransform();
    this.roadWaterMask.setFromMatrix(this.sea.clip.localTransform);
    this.world.addChild(this.sea.clip, this.sea, this.roadWaterMask, this.roadArt, this.atmosphere);
    if (app.renderer.name === 'canvas') this.roadWaterMask.visible = false;
    else this.roadArt.setMask({ mask: this.roadWaterMask, inverse: true });

    this.resourceIcons.zIndex = this.yields.zIndex;
    this.world.addChild(this.yields, this.resourceIcons, this.atmosphere.birdLayer);

    this.pathGraphic = new Graphics();
    this.pathGraphic.zIndex = 18000;
    this.pathMarkers.zIndex = 18000;
    this.world.addChild(this.pathGraphic, this.pathMarkers);

    this.pathLabel = new Text({
      resolution: this.textResolution,
      text: '',
      style: {
        fontSize: 11,
        fontWeight: 'bold',
        fill: 0xfefae0,
        stroke: { color: 0x14100c, width: 3 },
      },
    });
    this.pathLabel.anchor.set(0.5, 1);
    this.pathLabel.zIndex = 18000;
    this.pathLabel.visible = false;
    this.world.addChild(this.pathLabel);

    const rallyDiamond = [-TILE_W/2,0, 0,-TILE_H/2, TILE_W/2,0, 0,TILE_H/2];
    this.rallyMarker.addChild(new Graphics()
      .poly(rallyDiamond).fill({color:0xffcf75,alpha:.18}).stroke({color:0x30251a,width:6,join:'round'})
      .poly(rallyDiamond).stroke({color:0xffda86,width:3,join:'round'}));
    this.rallySeal = this.rallyMarker.addChild(new Sprite(tactical.textures['path_dest_move.png']));
    this.rallySeal.anchor.set(.5);
    this.world.addChild(this.rallyMarker);
    this.rallyMarker.zIndex = 100001;
    this.rallyMarker.visible = false;

    this.selectionRing = new Sprite(tactical.textures['select_ring.png']);
    this.selectionRing.anchor.set(0.5);
    this.selectionRing.zIndex = 4;
    this.selectionRing.visible = false;
    this.actors.addChild(this.selectionRing);

    const tileOutline = [-TILE_W / 2, 0, 0, -TILE_H / 2, TILE_W / 2, 0, 0, TILE_H / 2];
    this.hoverGraphic = new Graphics()
      .poly(tileOutline).stroke({ color: 0x423a26, width: 2.2, alpha: .52, join: 'round' })
      .poly(tileOutline).stroke({ color: 0xffe5ad, width: 1, alpha: .88, join: 'round' });

    this.hoverGraphic.visible = false;
    this.world.addChild(this.hoverGraphic);

    this.fxContainer = new Container();
    this.fxContainer.zIndex = 99999;
    this.world.addChild(this.fxContainer);

    this.centerOnHome();
    // Start the first frame near the homeland, then ease into the capital.
    this.camera.x = this.camera.targetX + (this.reducedMotion.matches ? 0 : 56);
    this.camera.y = this.camera.targetY + (this.reducedMotion.matches ? 0 : 28);
    this.bindInput();

    this.app.ticker.add((ticker) => {
      const oldZoom = this.zoom;
      // Discard time spent in a suspended tab while retaining real frame time during navigation.
      const dt = ticker.elapsedMS > 1000 || document.hidden ? 0 : ticker.elapsedMS / 1000;
      this.camera.tick(dt, this.reducedMotion.matches);
      this.camera.constrain(
        this.app.screen.width,
        this.app.screen.height,
        this.state.map.width,
        this.state.map.height,
      );
      const moved =
        this.world.x !== this.camera.x || this.world.y !== this.camera.y || oldZoom !== this.zoom;
      if (moved) {
        this.cameraMovedAt = performance.now();
        this.world.position.set(this.camera.x, this.camera.y);
        this.world.scale.set(this.zoom);
      }
      const changedScale = this.strategic !== this.camera.strategic;
      if (oldZoom !== this.zoom || changedScale) this.callbacks.onZoomChange?.(this.zoom, this.camera.strategic);
      if (this.dirty || moved || changedScale) {
        if (this.rallyTarget) this.positionRallyMarker(this.rallyTarget);
        this.renderVisibleWindow(this.dirty);
        this.dirty = false;
        if (!this.isDragging && this.hoverPoint)
          this.updateHover(this.hoverPoint.x, this.hoverPoint.y);
      }
      this.updateAmbientAndTweens();
    });
  }

  static async create(
    container: HTMLElement,
    state: GameState,
    callbacks?: IsoMapCallbacks,
  ): Promise<IsoMapView> {
    const app = new Application();
    await app.init({
      preference: prefersCanvasMap() ? 'canvas' : undefined,
      antialias: true,
      backgroundColor: 0x45483c,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      resizeTo: container,
    });
    container.appendChild(app.canvas);

    const atlas = <S extends SpritesheetData = SpritesheetData>(path: string) =>
      Assets.load<Spritesheet<S>>({
        src: '/assets/' + path + '/atlas.json',
        data: {
          cachePrefix: path + '/',
          textureOptions: { autoGenerateMipmaps: path.startsWith('terrain_connected/') || path.startsWith('units/') || path === 'armies' || path === 'ui/resources' },
        },
      });
    const [
      terrain,
      features,
      parchment,
      tactical,
      territoryRule,
      roads,
      yields,
      resources,
      chrome,
      clouds,
      wildlife,
      cities,
      sites,
      village,
      armies,
      units,
    ] = await Promise.all([
      TerrainGround.load(),
      atlas('terrain_connected/relief'),
      Assets.load<Texture>('/assets/terrain_connected/chart.webp'),
      atlas('ui/tactical'),
      Assets.load<Texture>({
        src: '/assets/ui/tactical/territory-rule.png',
        data: { autoGenerateMipmaps: true },
      }),
      Assets.load<Texture>({
        src: '/assets/terrain_connected/roads/earth.png', data: { addressMode: 'repeat' },
      }),
      TileYieldOverlay.load(app.renderer),
      atlas('ui/resources'),
      Promise.all(
        ['city_ribbon', 'progress_track', 'progress_fill', 'city-seal', 'city-seal-ribbon', 'unit-marker', 'branch-marker'].map(
          (name) => Assets.load<Texture>({
            src: '/assets/ui/chrome/' + name + '.png',
            data: { autoGenerateMipmaps: name.startsWith('city-seal') || name === 'branch-marker' },
          }),
        ),
      ),
      atlas('ambient/clouds'),
      atlas('ambient/wildlife'),
      atlas<CityAtlas>('cities'),
      atlas('terrain_connected/sites'),
      Assets.load<Texture>({ src: '/assets/events/village.webp', data: { autoGenerateMipmaps: true } }),
      atlas('armies'),
      (() => {
        const activeTypes = new Set(Object.values(state.units).map((u) => UNITS_BY_ID[u.typeId]?.refitOf ?? u.typeId));
        const initialUnits = UNIT_LIST.filter((u) => u.era === 1 || activeTypes.has(u.id));
        return Promise.all(initialUnits.map(async ({ id }) => [id, await atlas('units/' + id)] as const));
      })(),
    ]);
    await Promise.all([
      document.fonts.load('bold 12px "Cinzel Variable"'),
      document.fonts.load('bold 10px "Source Sans 3 Variable"'),
    ]);
    await document.fonts.ready;
    const view = new IsoMapView(
      app,
      state,
      terrain,
      features,
      parchment,
      tactical,
      territoryRule,
      new RoadArt(roads),
      yields,
      resources,
      chrome,
      new AmbientWorldLayer(clouds, wildlife, app.renderer.name !== 'canvas'),
      cities,
      Object.fromEntries(Object.entries({ ...sites.textures, village }).map(([name, tex]) => [name, sitePigment(tex)])),
      wildlife.textures,
      armies,
      Object.fromEntries(units),
      callbacks,
    );
    // Warm later-era unit atlases in the background so startup is not blocked by Era 2-4 sheets.
    const deferred = UNIT_LIST.filter(({ id }) => !view.unitSheets[id]);
    if (deferred.length) {
      void Promise.all(
        deferred.map(async ({ id }) => {
          try {
            view.unitSheets[id] = await atlas('units/' + id);
          } catch {
            // Keep warrior fallback if a deferred atlas fails to load.
          }
        }),
      ).then(() => {
        if (Object.values(view.state.units).some((u) => deferred.some((d) => d.id === (UNITS_BY_ID[u.typeId]?.refitOf ?? u.typeId)))) {
          view.renderVisibleWindow(true);
        }
      });
    }
    return view;
  }

  setState(
    nextState: GameState,
    events: SimEvent[] = [],
    selectedUnitId = this.selectedUnitId,
  ): void {
    const previous = this.state;
    this.state = nextState;
    if (
      nextState.seed !== previous.seed ||
      nextState.map.width !== previous.map.width ||
      nextState.map.height !== previous.map.height
    ) {
      this.ground.reset();
      this.variants = terrainVariants(nextState);
    } else if (events.some(event => event.type === 'TILE_TERRAFORMED') ||
        (!events.length && nextState.map.tiles !== previous.map.tiles &&
          nextState.map.tiles.some((tile, i) => tile.terrain !== previous.map.tiles[i]?.terrain))) {
      this.variants = terrainVariants(nextState);
    }
    for (const id of this.unitFacing.keys()) if (!nextState.units[id]) this.unitFacing.delete(id);
    this.hoverKey = '';
    if (
      selectedUnitId &&
      this.state.units[selectedUnitId]?.ownerCivId !== this.state.civs.find((c) => c.isHuman)?.id
    )
      selectedUnitId = null;
    if (this.selectedUnitId !== selectedUnitId || this.moveMode === 'group') this.setMoveMode(false);
    this.selectedUnitId = selectedUnitId;

    for (const ev of events) {
      const animate = this.effects && !this.reducedMotion.matches;
      if (ev.type === 'UNIT_MOVED') {
        const dir = computeFacing(ev.from, ev.to, this.state.map.width);
        this.unitFacing.set(ev.unitId, dir);
        if (!animate) {
          this.activeTweens.delete(ev.unitId);
          continue;
        }
        const { width, tiles } = this.state.map;
        const legs = ev.path.map((target, index) => {
          const source = index ? ev.path[index - 1]! : ev.from;
          const from = getTileIndex(source.x, source.y, width), to = getTileIndex(target.x, target.y, width);
          const heading = roadDirection(this.state, from, to);
          const connected = !!(tiles[from]?.hasRailroad && tiles[to]?.hasRailroad && heading >= 0 &&
            roadConnected(tiles[from]!, tiles[to]!, heading));
          return { from, to, heading, facing: computeFacing(source, target, width), connected };
        });
        const followsRail = legs.some(leg => leg.connected);
        const origin = this.visibleUnits.find(entry => entry.unit.id === ev.unitId &&
          entry.unit.pos.x === ev.from.x && entry.unit.pos.y === ev.from.y);
        const tween = {
          unitId: ev.unitId,
          fromIso: gridToIso(nearestColumn(ev.from.x, ev.to.x, this.state.map.width), ev.from.y),
          toIso: gridToIso(ev.to.x, ev.to.y),
          dir,
          startTime: performance.now(),
          duration: followsRail ? Math.min(850, legs.length * 180) : 220,
          rail: followsRail ? { legs, startX: origin?.footX, startY: origin?.footY } : undefined,
        };
        this.activeTweens.set(ev.unitId, tween);
      } else if (ev.type === 'COMBAT_RESOLVED' || ev.type === 'RANGED_ATTACK_RESOLVED') {
        // The HUD still reports a lost scout when its defeat removes our sight of this tile.
        if (getTileVisibility(this.state.civs.find(c => c.isHuman)!, ev.target.x, ev.target.y, this.state.map.width) !== 'VISIBLE') continue;
        if (!this.isDragging && !this.camera.keys.size) this.panToTile(ev.target.x, ev.target.y);
        if (!animate) continue;
        const attacker = previous.units[ev.attackerId];
        if (attacker) {
          const dir = computeFacing(attacker.pos, ev.target, this.state.map.width);
          this.unitFacing.set(attacker.id, dir);
          this.attacks.set(attacker.id, { dir, until: performance.now() + 300 });
          if (ev.type === 'COMBAT_RESOLVED' && ev.defenderId && nextState.units[ev.defenderId]) {
            const defenderDir = computeFacing(ev.target, attacker.pos, this.state.map.width);
            this.attacks.set(ev.defenderId, { dir: defenderDir, until: performance.now() + 300 });
          }
        }
        if (ev.type === 'RANGED_ATTACK_RESOLVED') {
          const hitText = ev.damage
            ? `−${ev.damage} HP${ev.defenderHpAfter ? ` (${ev.defenderHpAfter} left)` : ' · Defeated'}`
            : 'Miss';
          const good = ev.damage > 0 ? attacker?.ownerCivId === this.humanId : attacker?.ownerCivId !== this.humanId;
          this.spawnCombatFx(ev.target, good, hitText);
        } else {
          const attackerIsHuman = attacker?.ownerCivId === this.humanId;
          const defenderUnit = ev.defenderId ? previous.units[ev.defenderId] : undefined;
          const defenderIsHuman = defenderUnit?.ownerCivId === this.humanId || ev.siteOwnerId === this.humanId;
          const survivor = ev.attackerWon
            ? nextState.units[ev.attackerId]
            : ev.defenderId
              ? nextState.units[ev.defenderId]
              : undefined;
          const hpNote = survivor ? ` · ${survivor.hp}/${survivor.maxHp} HP` : '';
          const good = attackerIsHuman ? ev.attackerWon : defenderIsHuman ? !ev.attackerWon : ev.attackerWon;
          const text = ev.withdrew
            ? `Withdrew${hpNote}`
            : attackerIsHuman
              ? ev.attackerWon
                ? `Won${hpNote}`
                : `Defeated${hpNote}`
              : defenderIsHuman
                ? ev.attackerWon
                  ? `Lost unit${hpNote}`
                  : `Defended${hpNote}`
                : ev.attackerWon
                  ? `Attacker won${hpNote}`
                  : `Repelled${hpNote}`;
          this.spawnCombatFx(ev.target, good, text);
        }
      }
    }

    this.refreshReachable();
    if (!this.hoverPoint) this.clearHover();
    this.dirty = true;
  }

  setSelectedUnit(unitId: string | null): void {
    if (this.selectedUnitId === unitId && !this.moveMode) return;
    this.setMoveMode(false);
    this.selectedUnitId = unitId;
    this.refreshReachable();
    if (!this.hoverPoint) this.clearHover();
    this.dirty = true;
  }

  setRally(ids: Set<string>, picking: boolean, target?: GridCoord) {
    this.rallyIds = new Set(ids);
    this.rallyPicking = picking;
    this.rallyTarget = target;
    this.rallyMarker.visible = false;
    this.setMoveMode(false);
    if (target) this.positionRallyMarker(target);
    this.dirty = true;
  }

  private positionRallyMarker(tile: GridCoord) {
    const {sx,sy} = gridToIso(this.displayColumn(tile.x), tile.y);
    this.rallyMarker.position.set(sx, sy + TILE_H / 2);
    this.rallySeal.setSize(40 / this.zoom, 40 / this.zoom);
    this.rallyMarker.visible = true;
  }

  private cityBannerAt(wx: number, wy: number) {
    for (const banner of this.cityBanners.values()) {
      if (banner.visible && banner.getLocalBounds().containsPoint((wx-banner.x)/banner.scale.x,(wy-banner.y)/banner.scale.y))
        return this.state.cities[banner.label];
    }
  }

  private rallyTile(x: number, y: number): GridCoord | undefined {
    const wx = (x - this.world.x) / this.zoom, wy = (y - this.world.y) / this.zoom;
    const city = this.cityBannerAt(wx, wy);
    if (city) return city.pos;
    const tile = isoToGrid(wx,wy);
    if (tile.y < 0 || tile.y >= this.state.map.height || this.displayColumn(wrapX(tile.x,this.state.map.width)) !== tile.x) return;
    return {x:wrapX(tile.x,this.state.map.width),y:tile.y};
  }

  private displayColumn(x: number) {
    const center = (this.app.screen.width / 2 - this.camera.x) / TILE_W
      + (this.app.screen.height / 2 - this.camera.y) / TILE_H;
    return nearestColumn(x, center / this.zoom - .5, this.state.map.width);
  }

  inspectTile(pos: GridCoord) {
    const {targetX, targetY, targetZoom} = this.camera;
    this.panToTile(pos.x, pos.y);
    return () => {
      this.camera.stop();
      this.camera.targetZoom = targetZoom;
      this.camera.glide(targetX, targetY);
    };
  }

  panToTile(gx: number, gy: number) {
    this.clearHover();
    this.hoverPoint = undefined;
    const { sx, sy } = gridToIso(this.displayColumn(gx), gy);
    this.camera.glide(
      this.app.screen.width / 2 - sx * this.camera.targetZoom,
      this.app.screen.height / 2 - (sy + TILE_H / 2) * this.camera.targetZoom,
    );
  }

  showLoyalty(cityId:string) {
    this.loyaltyCityId=cityId;
    const city=this.state.cities[cityId];
    if (city) this.panToTile(city.pos.x,city.pos.y);
    this.dirty=true;
  }

  private refreshReachable(): void {
    const unit = !this.rallyPicking && !this.rallyTarget && this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (this.moveMode === 'group' && unit) {
      const members = getMoveGroup(this.state, unit);
      this.reachable = getReachableTiles(this.state, unit.id, members);
    } else {
      this.reachable = unit ? getReachableTiles(this.state, unit.id) : new Map();
      if (this.moveMode === 'unit' && unit) {
        for (const ship of Object.values(this.state.units)) {
          if (canEmbark(this.state, unit, ship))
            this.reachable.set(ship.pos.x + ',' + ship.pos.y, {coord:ship.pos, cost:unit.movesLeft, isAttackTarget:false});
        }
      }
      if (this.moveMode === 'attack' && unit) {
        for (const [key,tile] of this.reachable)
          if (!tile.isAttackTarget || !this.isVisible(tile.coord.x, tile.coord.y) || (UNITS_BY_ID[unit.typeId]?.rangedShot && !tile.shot))
            this.reachable.delete(key);
        for (const actor of [...Object.values(this.state.units), ...Object.values(this.state.cities)]) {
          if (actor.ownerCivId !== unit.ownerCivId && surpriseWarTarget(this.state, unit, actor.pos))
            this.reachable.set(actor.pos.x + ',' + actor.pos.y, {coord:actor.pos, cost:1, isAttackTarget:true, shot:!!UNITS_BY_ID[unit.typeId]!.rangedShot});
        }
      }
    }
    this.refreshSettleSites();
    const previous = this.pinnedCombat;
    this.pinnedCombat = null;
    if (unit) {
      const targets = [...this.reachable.values()].filter(tile => tile.isAttackTarget && this.isVisible(tile.coord.x, tile.coord.y));
      const preferred = previous?.odds.attackerId === unit.id && targets.find(({coord}) =>
        coord.x === previous.target.x && coord.y === previous.target.y);
      const target = preferred || targets[0];
      if (target) this.pinnedCombat = this.combatReadout(unit.id, target.coord, true);
    }
    this.callbacks.onCombat?.(this.pinnedCombat);
  }

  private campRewardHint() {
    const civ = this.state.civs.find(c => c.isHuman)!;
    const cityChance = campSettlementChance(civ);
    const options = [];
    if (cityChance) options.push(Math.round(cityChance * 100) + '% chance of a city (3+ tiles from every city)');
    if (getAvailableTechs(this.state, civ.id).length)
      options.push(Math.round(BALANCE.barbarians.campResearchChance * 100) + '% chance of science');
    const bounty = DISCOVERIES.camp.find(reward => reward.kind === 'gold')!.amount;
    return 'On occupation, collect ' + bounty + ' gold.' +
      (options.length ? ' You also have a ' + options.join(' or a ') + '.' : '');
  }

  private combatReadout(unitId: string, target: GridCoord, inRange: boolean): CombatReadout | null {
    const odds = previewCombat(this.state, unitId, target);
    if (!odds) return null;
    const defender = odds.defenderId && this.state.units[odds.defenderId];
    const ownerId = defender ? defender.ownerCivId : odds.siteOwnerId;
    const owner = ownerId ? unitAllegiance(this.state, this.humanId, ownerId) : undefined;
    const surprise = (this.moveMode === 'attack' || !this.moveMode) && surpriseWarTarget(this.state, this.state.units[unitId]!, target);
    let context = `In range · ${owner ? owner.name + ' ' : ''}(${target.x}, ${target.y})`;
    if (!inRange) {
      const attacker = this.state.units[unitId]!;
      const bow = UNITS_BY_ID[attacker.typeId]?.rangedShot;
      context = owner && owner.treaty !== 'war' ? owner.name + ' · ' + owner.stance
        : this.moveMode === 'group' ? 'Groups move together. Units attack individually.' :
          bow && odds.shot && chebyshevDistance(attacker.pos, target, this.state.map.width) > bow.range
            ? 'Outside bow range' : 'Attack unavailable this turn';
    }
    if (surprise && this.moveMode === 'attack') context = 'Attacking starts a war with ' + owner?.name + '.';
    if (!defender && !odds.shot && UNITS_BY_ID[this.state.units[unitId]!.typeId]?.domain === 'land' &&
        this.state.map.tiles[getTileIndex(target.x, target.y, this.state.map.width)]?.hasBarbarianCamp)
      context += ' · ' + this.campRewardHint();
    return {odds, target, context, inRange, ...(surprise && {surpriseWarOn:surprise})};
  }

  private spawnCombatFx(target: GridCoord, attackerWon: boolean, label?: string): void {
    const { sx, sy } = gridToIso(this.displayColumn(target.x), target.y);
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

    const labelText = label ?? (attackerWon ? 'Victory!' : 'Defeated');
    const dmgLabel = new Text({
      resolution: this.textResolution,
      text: labelText,
      style: {
        fontSize: 15,
        fontWeight: 'bold',
        fill: attackerWon ? 0xffe58f : 0xff8a80,
        stroke: { color: 0x1a120b, width: 3.5 },
      },
    });
    dmgLabel.anchor.set(0.5);
    dmgLabel.position.set(cx, cy - 16);
    this.fxContainer.addChild(dmgLabel);

    const start = performance.now();
    const duration = 1500;
    const tick = () => {
      const elapsed = performance.now() - start;
      if (elapsed >= duration) {
        for (const p of particles) {
          this.fxContainer.removeChild(p.g);
          p.g.destroy();
        }
        this.fxContainer.removeChild(dmgLabel);
        dmgLabel.destroy();
        this.app.ticker.remove(tick);
        return;
      }
      const pt = Math.min(1, elapsed / 600);
      for (const p of particles) {
        p.g.x += p.vx;
        p.g.y += p.vy;
        p.g.alpha = Math.max(0, 1 - pt * 1.3);
      }
      const lt = elapsed / duration;
      dmgLabel.y = cy - 16 - lt * 34;
      dmgLabel.alpha = lt < 0.6 ? 1 : Math.max(0, 1 - (lt - 0.6) / 0.4);
    };
    this.app.ticker.add(tick);
  }

  private unitFrame(unit: Unit, pose: 'idle' | 'move' | 'attack', dir: FacingDir): Texture {
    const color = this.civColor(unit.ownerCivId);
    if (isCoastEmbarked(this.state, unit)) return shipWaterline(unitPigment(this.siteTextures.trading_barge!, 'trading_barge', color));
    const model = unitArtId(unit.typeId);
    const sheet = this.unitSheets[model] ?? this.unitSheets['warrior']!;
    const frame = pose + '_' + dir + '.png';
    const painting = (unit.isArmy && this.armySheet.textures[model + '_' + frame])
      || sheet.textures[frame] || sheet.textures['idle_' + dir + '.png'] || sheet.textures['idle_se.png']!;
    const painted = unitPigment(painting, model, color);
    return UNITS_BY_ID[unit.typeId]?.domain === 'naval' ? shipWaterline(painted) : painted;
  }

  private updateAmbientAndTweens(): void {
    const now = performance.now();

    for (const { unit, shadow, sprite, badge, badgeOffset, footing, footX, footY, height } of this.visibleUnits) {
      const tween = this.activeTweens.get(unit.id);
      if (tween) {
        const t = Math.min(1, (now - tween.startTime) / tween.duration);
        const remaining = (1 - t) ** 3;
        sprite.position.set(
          footX + (tween.fromIso.sx - tween.toIso.sx) * remaining,
          footY + (tween.fromIso.sy - tween.toIso.sy) * remaining,
        );
        let facing = tween.dir;
        if (tween.rail) {
          const { legs, startX, startY } = tween.rail;
          const travel = t * legs.length;
          const index = Math.min(legs.length - 1, Math.floor(travel));
          const leg = legs[index]!;
          facing = leg.facing;
          const progress = travel - index;
          const reverse = (leg.heading + 4) % 8;
          const hub = (tileIndex: number, heading: number) => {
            const tile = this.state.map.tiles[tileIndex]!;
            const track = this.roadArt.pointOnArm(tileIndex, heading, 1);
            if (tile.hasRailroad && track) return track;
            const {sx, sy} = gridToIso(nearestColumn(tile.x, unit.pos.x, this.state.map.width), tile.y);
            return { x:sx, y:sy + TILE_H * .62 };
          };
          const from = hub(leg.from, leg.heading), to = hub(leg.to, reverse);
          const first = index === 0, last = index === legs.length - 1;
          const ax = first ? startX ?? from.x : from.x, ay = first ? startY ?? from.y : from.y;
          const bx = last ? footX : to.x, by = last ? footY : to.y;
          const leaving = progress < .5, u = Math.abs(2 * progress - 1);
          const point = leg.connected && this.roadArt.pointOnArm(leaving ? leg.from : leg.to, leaving ? leg.heading : reverse, u);
          if (point) {
            // Ease between the garrison footing and the track, meeting the rail at the shared edge.
            sprite.position.set(point.x + (leaving ? ax - from.x : bx - to.x) * u * u,
              point.y + (leaving ? ay - from.y : by - to.y) * u * u);
          } else {
            sprite.position.set(ax + (bx - ax) * progress, ay + (by - ay) * progress);
          }
        }
        if (!this.attacks.has(unit.id)) {
          const tex = this.unitFrame(unit, t < 1 ? 'move' : 'idle', facing);
          const faceWest = isCoastEmbarked(this.state, unit) && facing.endsWith('w');
          setUnitFrame(sprite, tex, height, faceWest);
          setUnitFrame(shadow, tex, height, faceWest);
        }
      }
      shadow.position.set(sprite.x + 1.8, sprite.y + 1.5);
      badge.position.set(sprite.x, sprite.y + badgeOffset);
      footing.position.set(sprite.x, tween ? sprite.y : footY);
      if (unit.id === this.selectedUnitId || (this.selectedUnitId && unit.cargoUnitIds.includes(this.selectedUnitId)))
        this.selectionRing.position.copyFrom(footing.position);
    }
    this.fadeUnitLabels(now);
    for (const [id, tween] of this.activeTweens) {
      if (now >= tween.startTime + tween.duration) this.activeTweens.delete(id);
    }
    for (const [id, attack] of this.attacks)
      if (now >= attack.until) {
        this.attacks.delete(id);
        this.dirty = true;
      }
    this.atmosphere.visible = this.effects && !this.reducedMotion.matches;
    this.cloudMask.visible = this.atmosphere.cloudLayer.visible = this.atmosphere.visible;
    this.atmosphere.birdLayer.visible = this.atmosphere.visible;
    // The canvas backend paints the shoreline but cannot clip moving waves with a sprite mask.
    this.sea.clip.visible = this.sea.visible =
      this.atmosphere.visible && this.sea.hasWater && this.app.renderer.name !== 'canvas';
    if (this.atmosphere.visible) {
      const elapsed = this.app.ticker.elapsedMS;
      const dt = Math.min(250, elapsed) / 1000;
      const view = {
          left: -this.world.x / this.zoom,
          top: -this.world.y / this.zoom,
          width: this.app.screen.width / this.zoom,
          height: this.app.screen.height / this.zoom,
      };
      if (this.sea.visible) this.sea.tick(dt, view);
      this.atmosphere.tick(dt, elapsed > 20, view, this.state);
    }
    const pulse = this.atmosphere.visible ? Math.sin(now * 0.003) : 0;
    this.selectionRing.alpha = 0.88 + 0.12 * pulse;
    this.selectionRing.scale.set(this.selectionRingScale + 0.015 * pulse);
  }

  setGrid(enabled: boolean) {
    this.tileGrid.visible = enabled;
  }
  setYields(enabled: boolean) {
    if (this.yields.visible === enabled) return;
    this.yields.visible = enabled;
    this.dirty = true;
  }
  /** Show up to three suggested city sites while one of the player's settlers is selected. */
  setSiteSuggestions(enabled: boolean) {
    if (this.siteSuggestions === enabled) return;
    this.siteSuggestions = enabled;
    this.refreshSettleSites();
    this.dirty = true;
  }

  private refreshSettleSites(): void {
    this.settleSites = new Map();
    const unit = this.selectedUnitId ? this.state.units[this.selectedUnitId] : undefined;
    const def = unit && UNITS_BY_ID[unit.typeId];
    if (!this.siteSuggestions || !unit || !def?.canFoundCity || unit.ownerCivId !== this.humanId || this.state.winner) return;
    const {sites} = surveySettleSites(this.state, unit.pos, unit.ownerCivId);
    suggestedSites(sites, this.state.map.width).forEach((site, i) => this.settleSites.set(site.pos.x + ',' + site.pos.y, {site, rank: i + 1}));
  }

  setResourceIcons(enabled: boolean) {
    if (this.resourceIcons.visible === enabled) return;
    this.resourceIcons.visible = enabled;
    if (!enabled) this.resourceTip.hidden = true;
    this.dirty = true;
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
      Object.values(this.state.cities).find((c) => c.ownerCivId === this.humanId) ??
      Object.values(this.state.units).find((u) => u.ownerCivId === this.humanId);
    const target = home
      ? home.pos
      : { x: Math.floor(this.state.map.width / 2), y: Math.floor(this.state.map.height / 2) };
    this.panToTile(target.x, target.y);
  }

  toggleMoveMode(group = false): void {
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!unit || unit.transportId || unit.resting || (group && getMoveGroup(this.state, unit).length < 2)) return;
    this.setMoveMode(group ? 'group' : this.moveMode === 'unit' || this.moveMode === 'group' ? false : 'unit');
  }

  toggleAttackMode(): void {
    const unit = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!unit || unit.transportId || unit.resting || isCoastEmbarked(this.state, unit) || !unit.movesLeft || !UNITS_BY_ID[unit.typeId]?.attack) return;
    this.setMoveMode(this.moveMode === 'attack' ? false : 'attack');
    this.app.canvas.focus({preventScroll:true});
  }

  setGuideDestination(show: boolean) {
    const human = this.state.civs.find(c => c.isHuman)!;
    const occupied = (p: GridCoord) => [...Object.values(this.state.units), ...Object.values(this.state.cities)]
      .some(actor => actor.pos.x === p.x && actor.pos.y === p.y);
    const tile = show && this.moveMode ? [...this.reachable.values()].find(({coord, isAttackTarget}) =>
      !isAttackTarget && getTileVisibility(human, coord.x, coord.y, this.state.map.width) === 'VISIBLE' && !occupied(coord))?.coord : undefined;
    if (this.guideDestination === tile) return;
    this.guideDestination = tile;
    this.dirty = true;
  }

  locateGuideTile(immediate = false) {
    if (!this.guideDestination) return;
    if (immediate) this.camera.stop();
    this.panToTile(this.guideDestination.x, this.guideDestination.y);
    if (immediate) {
      // The opening guide offers Enter immediately. Place the tile under the keyboard cursor first.
      this.camera.x = this.camera.targetX;
      this.camera.y = this.camera.targetY;
      this.world.position.set(this.camera.x,this.camera.y);
      this.dirty = true;
    }
    this.app.canvas.focus({preventScroll:true});
  }

  guideTileBounds() {
    if (!this.guideDestination) return;
    const {x,y} = this.guideDestination;
    const {sx,sy} = gridToIso(this.displayColumn(x),y);
    const z = this.world.scale.x, canvas = this.app.canvas.getBoundingClientRect();
    return new DOMRect(canvas.left + this.world.x + (sx - TILE_W / 2) * z,
      canvas.top + this.world.y + sy * z, TILE_W * z, TILE_H * z);
  }

  private setMoveMode(mode: MoveMode): void {
    this.moveMode = mode;
    this.refreshReachable();
    this.dirty = true;
    this.callbacks.onMoveModeChange?.(mode, !!this.pinnedCombat);
    this.hoverKey = '';
    this.clearRoute();
  }

  private routeTo(unit: Unit, target: GridCoord) {
    if (unit.transportId || unit.resting) return null;
    if (this.moveMode !== 'attack' && this.moveMode !== 'group' && UNITS_BY_ID[unit.typeId]!.domain === 'land') {
      const ship = Object.values(this.state.units).find(s => s.pos.x === target.x && s.pos.y === target.y && canEmbark(this.state, unit, s));
      if (ship) return {path:[target], turns:[1], attack:false, estimate:false, boardShip:ship};
    }
    const civ = this.state.civs.find(c => c.isHuman)!;
    const reachable = this.reachable.get(target.x + ',' + target.y);
    const seen = this.isVisible(target.x, target.y);
    const attack = seen && reachable?.isAttackTarget === true;
    if ((this.moveMode === 'attack' && !attack) || (this.moveMode === 'unit' && attack)) return null;
    if (!attack && reachable?.isSwap) return { path: [target], turns: [1], attack: false, estimate: false, swap: true };
    if (attack && reachable?.shot) return {path:[target], turns:[1], attack:true, estimate:false, shot:true};
    if (seen && !attack && this.state.map.tiles[getTileIndex(target.x, target.y, this.state.map.width)]?.hasBarbarianCamp) return null;
    if (seen && !attack && [...Object.values(this.state.units), ...Object.values(this.state.cities)].some(
      actor => actor.ownerCivId !== civ.id && actor.pos.x === target.x && actor.pos.y === target.y)) return null;
    const group = this.moveMode === 'group' ? getMoveGroup(this.state, unit) : undefined;
    const route = findPath(this.state, unit.id, target, civ, group);
    if (!route?.path.length) return null;
    let path = route.path;
    let turns = routeTurns(this.state, group ?? [unit], path);
    if (reachable && turns.at(-1) !== 1 && chebyshevDistance(unit.pos, target, this.state.map.width) === 1) {
      path = [target];
      turns = [1];
    }
    if (!turns.length) return null;
    if (attack) turns[turns.length - 1] = 1;
    const estimate = path.some(p => getTileVisibility(civ, p.x, p.y, this.state.map.width) === 'UNEXPLORED');
    return {path, turns, attack, estimate};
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
      this.clearRoute();
    };
    const cancelPointer = (e: PointerEvent) => {
      if (previewPointer === e.pointerId) endPreview();
      if (pointers.delete(e.pointerId)) {
        tapStart = null;
        this.camera.stop();
      }
      this.isDragging = pointers.size > 0;
      if (!this.isDragging) {
        delete canvas.dataset.panning;
        this.clearHover();
      }
    };
    canvas.addEventListener('pointerleave', (event) => {
      this.hoverPoint = undefined;
      const reading = event.relatedTarget instanceof Element && event.relatedTarget.closest('#tile-readout, #combat-preview');
      this.clearHover(!reading);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointercancel', cancelPointer);
    canvas.addEventListener('lostpointercapture', (e) => {
      if (pointers.has(e.pointerId) || previewPointer === e.pointerId) cancelPointer(e);
    });

    canvas.addEventListener('pointerdown', (e) => {
      this.resourceTip.hidden = true;
      this.camera.grab(e.timeStamp);
      this.hoverPoint = undefined;
      const p = localPoint(e);
      if (e.button === 2 && !this.rallyPicking && this.selectedUnitId && !pointers.size) {
        previewPointer = e.pointerId;
        this.isRightPreview = true;
        canvas.setPointerCapture(e.pointerId);
        this.updateHover(p.x, p.y);
      } else if (e.button === 0) {
        if (previewPointer !== null) endPreview();
        this.isDragging = true;
        pointers.set(e.pointerId, p);
        tapStart = pointers.size === 1 ? p : null;
        canvas.setPointerCapture(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const p = localPoint(e);
      const previous = pointers.get(e.pointerId);
      if (!previous) {
        if (!pointers.size && e.pointerType !== 'touch') {
          this.hoverPoint = p;
          this.updateHover(p.x, p.y);
        }
        return;
      }
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
        const oldSpan = distance(previous, other);
        const newSpan = distance(p, other);
        this.camera.zoomBetween(
          midpoint(previous, other),
          midpoint(p, other),
          oldSpan >= 1 && newSpan >= 1 ? newSpan / oldSpan : 1,
          true,
        );
      } else if (pointers.size === 1) {
        if (tapStart && distance(tapStart, p) <= slop(e)) return;
        const from = tapStart ?? previous;
        this.camera.drag(p.x - from.x, p.y - from.y, e.timeStamp);
      }
      tapStart = null;
      this.isDragging = true;
      canvas.dataset.panning = '';
    });

    canvas.addEventListener('pointerup', (e) => {
      const p = localPoint(e);
      const overMap = document.elementFromPoint(e.clientX, e.clientY) === canvas;
      // Re-evaluate the pointer even when the release stays on the same tile.
      this.hoverKey = '';
      if (previewPointer === e.pointerId) {
        if (overMap && e.button === 2) this.issueOrderTo(this.pickOrderTile(p.x, p.y));
        endPreview();
        if (overMap) this.updateHover(p.x, p.y);
        else this.clearHover();
        return;
      }
      if (!pointers.delete(e.pointerId)) return;
      const tapped = overMap && tapStart && distance(tapStart, p) <= slop(e);
      tapStart = null;
      this.isDragging = pointers.size > 0;
      if (!this.isDragging) delete canvas.dataset.panning;
      if (!tapped && !pointers.size && !this.reducedMotion.matches)
        this.camera.release(e.timeStamp);
      if (tapped) {
        if (e.shiftKey) {
          const wx = (p.x - this.world.x) / this.zoom, wy = (p.y - this.world.y) / this.zoom;
          const hit = this.visibleUnits.find(({unit, badge, sprite}) => unit.ownerCivId === this.humanId &&
            [badge,sprite].some(obj => obj.visible && obj.getLocalBounds().containsPoint((wx-obj.x)/obj.scale.x,(wy-obj.y)/obj.scale.y)));
          const tile = hit?.unit.pos ?? this.rallyTile(p.x,p.y);
          if (tile) this.callbacks.onRallySelect?.(Object.values(this.state.units).filter(u => u.ownerCivId === this.humanId &&
            u.pos.x === tile.x && u.pos.y === tile.y).map(u => u.id));
        } else if (this.rallyPicking) {
          const target = this.rallyTile(p.x,p.y);
          if (target) this.callbacks.onRally?.(target);
        } else if (this.moveMode && this.selectedUnitId) {
          this.issueOrderTo(this.pickOrderTile(p.x, p.y));
        } else {
          this.handleTileClick(p.x, p.y);
        }
      }
      if (!pointers.size && overMap) {
        if (e.pointerType !== 'touch') this.hoverPoint = p;
        this.updateHover(p.x, p.y);
      } else if (!pointers.size) this.clearHover();
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const mode = e.deltaMode;
        const dy = e.deltaY * (mode === 1 ? 16 : mode === 2 ? canvas.clientHeight : 1);
        const p = localPoint(e);
        const delta = Math.max(-32, Math.min(32, dy));
        this.camera.zoomBetween(p, p, Math.exp(-delta * 0.008), false);
        this.hoverPoint = p;
        this.updateHover(p.x, p.y);
      },
      { passive: false },
    );

    window.addEventListener('keyup', (e) => {
      if (this.camera.keys.delete(e.key.toLowerCase()) && document.activeElement === canvas) {
        const tile = isoToGrid(
          (this.app.screen.width / 2 - this.world.x) / this.zoom,
          (this.app.screen.height / 2 - this.world.y) / this.zoom,
        );
        document.getElementById('map-position')!.textContent =
          'Tile ' +
          wrapX(tile.x, this.state.map.width) +
          ', ' +
          tile.y +
          '. ' +
          document.getElementById('hud-terrain')!.textContent;
      }
    });
    window.addEventListener('blur', () => {
      this.camera.stop();
      endPreview();
      pointers.clear();
      tapStart = null;
      this.isDragging = false;
      delete canvas.dataset.panning;
      this.hoverPoint = undefined;
      this.clearHover();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.resourceTip.hidden) {
        this.resourceTip.hidden = true;
        this.hoverPoint = undefined;
      }
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector('dialog[open], #stack-roster:popover-open') ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input, select, textarea, [role=combobox], [contenteditable]'))
      )
        return;
      const layer = {g: 'btn-grid', y: 'btn-yields', q: 'btn-resources'}[e.key.toLowerCase()];
      if (layer && !e.repeat) {
        e.preventDefault();
        document.getElementById(layer)!.click();
        return;
      }
      if (this.camera.keyDown(e.key.toLowerCase())) {
        this.hoverPoint =
          canvas === document.activeElement
            ? { x: this.app.screen.width / 2, y: this.app.screen.height / 2 }
            : undefined;
        e.preventDefault();
        return;
      }
      if (!e.repeat && e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        this.callbacks.onFinishTurn?.();
        return;
      }
      if (!e.repeat && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        this.callbacks.onNextUnit?.();
        return;
      }
      if (canvas === document.activeElement && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const x = this.app.screen.width / 2,
          y = this.app.screen.height / 2;
        this.camera.stop();
        this.updateHover(x, y);
        if (this.rallyPicking) {
          const target = this.rallyTile(x,y);
          if (target) this.callbacks.onRally?.(target);
        } else if (this.moveMode) {
          this.issueOrderTo(this.pickOrderTile(x, y));
        } else this.handleTileClick(x, y, true);
        return;
      }
      if (e.key === 'Escape') {
        if (this.rallyPicking || this.rallyTarget) this.callbacks.onCancelRally?.();
        endPreview();
        this.setMoveMode(false);
        return;
      }
      if (!this.rallyPicking && (e.key === 'm' || e.key === 'M') && this.selectedUnitId) {
        this.toggleMoveMode();
        return;
      }
      if (!e.repeat && !e.shiftKey) {
        const shortcutId = {
          f: 'btn-fortify',
          r: 'btn-rest',
          b: 'btn-found',
        }[e.key.toLowerCase()];
        if (shortcutId) {
          const btn = document.getElementById(shortcutId) as HTMLButtonElement | null;
          if (btn && !btn.hidden && !btn.disabled && !btn.classList.contains('hidden')) {
            e.preventDefault();
            btn.click();
          }
          return;
        }
      }
    });

    let { width, height } = this.app.screen;
    this.app.renderer.on('resize', (nextWidth, nextHeight) => {
      const dx = (nextWidth - width) / 2;
      const dy = (nextHeight - height) / 2;
      this.camera.x += dx;
      this.camera.targetX += dx;
      this.camera.y += dy;
      this.camera.targetY += dy;
      width = nextWidth;
      height = nextHeight;
      this.dirty = true;
    });
  }

  private pickOrderTile(screenX: number, screenY: number): GridCoord {
    const wx = (screenX - this.world.x) / this.zoom;
    const wy = (screenY - this.world.y) / this.zoom;
    const picked = isoToGrid(wx, wy);
    const selected = this.selectedUnitId && this.state.units[this.selectedUnitId];
    if (!selected) return picked;
    // The tutorial marks an empty reachable plot. An adjacent garrison's label may overlap it.
    if (this.moveMode === 'unit' && this.guideDestination?.y === picked.y &&
        this.guideDestination.x === wrapX(picked.x,this.state.map.width)) return picked;

    // A nameplate or painted figure can extend over a neighboring diamond.
    // Resolve the same tile for the forecast and for an order at that point.
    const label = this.visibleUnits.find(({badge}) => badge.visible && badge.getLocalBounds().containsPoint(
      (wx - badge.x) / badge.scale.x, (wy - badge.y) / badge.scale.y));
    const city = !label && this.cityBannerAt(wx, wy);
    if (city) return {x: nearestColumn(city.pos.x, picked.x, this.state.map.width), y: city.pos.y};
    const hit = label ?? this.visibleUnits.find(({sprite}) => {
      const {minX, minY, maxX, maxY} = sprite.visualBounds;
      const x = (wx - sprite.x) / sprite.scale.x, y = (wy - sprite.y) / sprite.scale.y;
      return x >= minX && x <= maxX && y >= minY && y <= maxY;
    });
    const unit = hit && this.state.units[hit.unit.id];
    if (!unit || unit.transportId || !this.isVisible(unit.pos.x, unit.pos.y)) return picked;
    if (unit.ownerCivId === this.humanId) {
      const orderingGarrison = hit?.garrison && (this.moveMode || this.isRightPreview);
      if (!orderingGarrison && (!(this.isRightPreview || this.moveMode === 'unit') || !canEmbark(this.state, selected, unit))) return picked;
    } else if (!UNITS_BY_ID[selected.typeId]?.attack) return picked;
    return { x: nearestColumn(unit.pos.x, picked.x, this.state.map.width), y: unit.pos.y };
  }

  private issueOrderTo(tile: GridCoord): void {
    if (!this.selectedUnitId) return;
    const picked = {x: wrapX(tile.x, this.state.map.width), y: tile.y};
    if (picked.y < 0 || picked.y >= this.state.map.height) return;

    const unit = this.state.units[this.selectedUnitId]!;
    const surprise = (this.moveMode === 'attack' || !this.moveMode) && surpriseWarTarget(this.state, unit, picked);
    if (surprise) {
      this.callbacks.onAttackTile?.(unit.id, picked, surprise);
      return;
    }
    const group = this.moveMode === 'group';
    const route = this.routeTo(unit, picked);
    if (!route) return;
    this.setMoveMode(false);
    if (route.boardShip) {
      this.callbacks.onBoardShip?.(unit.id, route.boardShip.id);
      return;
    }
    if (!route.attack) {
      this.callbacks.onMoveUnit?.(unit.id, route.path, group);
      return;
    }
    if (route.shot) {
      this.callbacks.onAttackTile?.(unit.id, picked);
      return;
    }
    const approach = route.path.slice(0, -1);
    if (approach.length) this.callbacks.onMoveUnit?.(unit.id, approach, false, false);
    const attacker = this.state.units[unit.id];
    if (attacker && attacker.movesLeft > 0 && chebyshevDistance(attacker.pos, picked, this.state.map.width) === 1)
      this.callbacks.onAttackTile?.(unit.id, picked);
  }

  private cityTarget(screenX: number, screenY: number, tileOnly = false) {
    const x = (screenX - this.world.x) / this.zoom, y = (screenY - this.world.y) / this.zoom;
    const tile = isoToGrid(x, y);
    const owner = this.humanId;
    if (!tileOnly) {
      const hits = (item: Container) => item.visible && item.getLocalBounds().containsPoint(
        (x - item.x) / item.scale.x, (y - item.y) / item.scale.y);
      const badge = this.visibleUnits.find(entry => entry.garrison && hits(entry.badge));
      if (badge?.garrison) return { city: badge.garrison, troop: true };
      const city = this.cityBannerAt(x, y);
      if (city?.ownerCivId === owner) return { city, troop: false };
      // The garrison stands to the right of the buildings. Keep the city center easy to hit.
      const figure = this.visibleUnits.find(entry => entry.garrison &&
        Math.abs(x - entry.sprite.x) <= 14 && hits(entry.sprite));
      if (figure?.garrison) return { city: figure.garrison, troop: true };
    }
    const gx = wrapX(tile.x, this.state.map.width);
    const city = Object.values(this.state.cities).find(c => c.ownerCivId === owner &&
      c.pos.x === gx && c.pos.y === tile.y);
    if (city) return { city, troop: false };
  }

  private handleTileClick(screenX: number, screenY: number, tileOnly = false): void {
    if (this.strategic && !tileOnly) {
      const city = this.cityBannerAt((screenX - this.world.x) / this.zoom, (screenY - this.world.y) / this.zoom);
      if (city) {
        this.panToTile(city.pos.x, city.pos.y);
        if (city.ownerCivId === this.humanId) this.callbacks.onOpenCity?.(city.id);
        return;
      }
    }
    const target = this.cityTarget(screenX, screenY, tileOnly);
    if (target && !target.troop) {
      // Match the hover label: a reachable city is a destination, otherwise its ledger opens.
      if (this.reachable.has(target.city.pos.x + ',' + target.city.pos.y)) this.issueOrderTo(target.city.pos);
      else this.callbacks.onOpenCity?.(target.city.id);
      return;
    }
    const picked = target ? {...target.city.pos} : this.pickOrderTile(screenX, screenY);
    picked.x = wrapX(picked.x, this.state.map.width);
    if (picked.y < 0 || picked.y >= this.state.map.height) return;

    const key = `${picked.x},${picked.y}`;
    const reach = this.reachable.get(key);

    const friendlyUnits = Object.values(this.state.units).filter(
      (u) => u.ownerCivId === this.humanId && u.pos.x === picked.x && u.pos.y === picked.y,
    );
    if (friendlyUnits.length > 0) {
      const idx = friendlyUnits.findIndex((u) => u.id === this.selectedUnitId);
      const next = friendlyUnits[(idx + 1) % friendlyUnits.length]!;
      this.callbacks.onSelectUnit?.(next.id);
      return;
    }

    if (this.selectedUnitId && (reach || surpriseWarTarget(this.state, this.state.units[this.selectedUnitId]!, picked))) {
      this.issueOrderTo(picked);
      return;
    }
    this.callbacks.onSelectUnit?.(null);
  }

  private clearHover(clearReadout = true) {
    this.resourceTip.hidden = true;
    if (this.rallyPicking) this.rallyMarker.visible = false;
    this.hoverKey = '';
    this.hoverGraphic.visible = false;
    this.clearRoute();
    delete this.app.canvas.dataset.hover;
    if (clearReadout) this.callbacks.onHover?.(null);
    this.callbacks.onCombat?.(this.pinnedCombat);
  }

  private updateHover(screenX: number, screenY: number): void {
    this.updateResourceTip(screenX, screenY);
    const rallyTile = this.rallyPicking ? this.rallyTile(screenX,screenY) : undefined;
    if (this.rallyPicking && !rallyTile) { this.clearHover(); return; }
    if (rallyTile) this.positionRallyMarker(rallyTile);
    const picked = rallyTile ? {x:this.displayColumn(rallyTile.x),y:rallyTile.y} : this.pickOrderTile(screenX, screenY);
    const target = !this.rallyPicking && !this.moveMode && !this.isRightPreview ? this.cityTarget(screenX, screenY) : undefined;
    if (target) {
      picked.x = nearestColumn(target.city.pos.x, picked.x, this.state.map.width);
      picked.y = target.city.pos.y;
    }

    const displayX = picked.x;
    picked.x = wrapX(displayX, this.state.map.width);
    const key = [displayX, picked.y, this.selectedUnitId, this.moveMode, this.isRightPreview, target?.troop].join(
      '/',
    );
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const human = this.state.civs.find((c) => c.isHuman)!;
    if (picked.y < 0 || picked.y >= this.state.map.height) {
      this.clearHover();
      return;
    }
    this.clearRoute();
    const selectedUnit = !this.rallyPicking && this.selectedUnitId ? this.state.units[this.selectedUnitId] : null;
    const preview = selectedUnit && (this.isRightPreview || this.moveMode) ? this.routeTo(selectedUnit, picked) : null;
    if (preview && selectedUnit) this.drawRoute(selectedUnit, displayX, preview);
    if (getTileVisibility(human, picked.x, picked.y, this.state.map.width) === 'UNEXPLORED') {
      this.hoverGraphic.visible = false;
      this.app.canvas.dataset.hover = preview || this.rallyPicking ? 'action' : 'map';
      this.callbacks.onHover?.(null);
      this.callbacks.onCombat?.(this.pinnedCombat);
      return;
    }

    const tile = this.state.map.tiles[getTileIndex(picked.x, picked.y, this.state.map.width)]!;
    const terrainDef = TERRAIN_BY_ID[tile.terrain];

    const { sx, sy } = gridToIso(displayX, picked.y);
    this.hoverGraphic.position.set(sx, sy + TILE_H / 2);
    this.hoverGraphic.zIndex = (displayX + picked.y) * 10 - .2;
    this.hoverGraphic.visible = true;

    const visible = this.isVisible(picked.x, picked.y);
    const attack = visible && this.reachable.get(`${picked.x},${picked.y}`)?.isAttackTarget === true;
    let nextCursor = attack ? 'attack' : preview ? 'action' : 'map';
    if (!preview) {
      const hasUnitOrCity =
        Object.values(this.state.units).some(
          (u) => u.ownerCivId === this.humanId && u.pos.x === picked.x && u.pos.y === picked.y,
        ) ||
        Object.values(this.state.cities).some(
          (c) => c.ownerCivId === this.humanId && c.pos.x === picked.x && c.pos.y === picked.y,
        );
      if (hasUnitOrCity) nextCursor = 'action';
    }
    this.app.canvas.dataset.hover = this.rallyPicking ? 'action' : nextCursor;

    const details: string[] = [];
    const siteHint = this.settleSites.get(picked.x + ',' + picked.y);
    if (siteHint) details.push(siteReasons(siteHint.site, siteHint.rank));
    const surprise = selectedUnit && (!this.moveMode || this.moveMode === 'attack') && surpriseWarTarget(this.state, selectedUnit, picked);
    if (surprise) {
      this.app.canvas.dataset.hover = 'attack';
      details.push('Attack to review a declaration of war');
    }
    if (target) details.push(target.troop ? 'Select garrison' :
      (this.reachable.has(picked.x + ',' + picked.y) ? 'Move to ' : 'Open ') + target.city.name);
    for (const home of Object.values(this.state.cities)) {
      if (!visible && home.ownerCivId !== human.id) continue;
      for (const route of home.tradeRoutes ?? []) {
        if (caravanTile(route) !== getTileIndex(tile.x, tile.y, this.state.map.width)) continue;
        const service = caravanService(this.state,home.ownerCivId,route.path).train ? 'rail freight' : 'caravan';
        details.push(home.ownerCivId === human.id
          ? home.name + ' ' + service + ' · ' + (route.step < route.path.length - 1 ? 'to ' + this.state.cities[route.destinationId]!.name : 'returning home')
          : 'Foreign ' + service);
      }
    }
    if (tile.terrain === 'ocean') {
      const domain = selectedUnit && UNITS_BY_ID[selectedUnit.typeId]?.domain;
      const research = oceanResearch(human);
      if (domain !== 'air' && research) details.push(research);
      else if (domain === 'naval') details.push('Deep ocean · use Move to sail');
      else if (selectedUnit?.transportId) details.push('Select the transport to sail');
      else if (domain !== 'air') details.push('Board a transport ship to cross deep ocean');
    } else if (selectedUnit && !selectedUnit.transportId && UNITS_BY_ID[selectedUnit.typeId]?.domain === 'land' && terrainDef?.domain === 'naval') {
      if (terrainDef.embarkTech && human.unlockedTechs.includes(terrainDef.embarkTech)) details.push('Coastal passage · use Move to sail');
      else details.push('Board a transport, or research Navigation for coastal passage');
    }
    if (tile.terrain === 'mountain') {
      const type = selectedUnit && UNITS_BY_ID[selectedUnit.typeId];
      if (type?.domain === 'air') details.push('Aircraft can fly over');
      else if (this.moveMode === 'group' && selectedUnit &&
        getMoveGroup(this.state, selectedUnit).some(u => !UNITS_BY_ID[u.typeId]!.crossesMountains))
        details.push('This group needs a route around the peak');
      else details.push(type?.crossesMountains ? 'Climbing ends movement for the turn' : 'Riflemen and Infantry can climb');
    }
    const defense = visible ? siteDefense(this.state, tile) : null;
    if (tile.hasBarbarianCamp) details.push('Barbarian camp · ' + this.campRewardHint());
    if (defense) details.push(defense.name + ' · Base defense ' + defense.base.strength + ' · ' + defense.hp + '/' + defense.base.hp + ' HP');
    if (tile.hasRuins) details.push('Ancient ruins · Move a unit here to investigate');
    if (tile.hasVillage) details.push('Village · Move a unit here to receive a gift');
    if (tile.improvement) {
      const improvement = IMPROVEMENTS_BY_ID[tile.improvement]!;
      const yieldName = {food:'food', prod:'production', trade:'trade'}[improvement.yield];
      details.push(improvement.name + ' · +' + improvement.bonus + ' ' + yieldName + ' when worked');
    }
    const resource = this.revealedResource(tile);
    if (resource) details.push(resourceSummary(this.state, human.id, resource.id) +
      (tile.connectedResource ? ' · this deposit supplies ' + depositCopies(tile) : resource.category !== 'bonus' && tile.ownerCivId === human.id ? ' · not connected yet' : ''));
    if (tile.hasRiver) details.push('River · +1 trade with a road after Engineering');
    if (tile.hasRoad) details.push(tile.terrain === 'mountain' ? 'Supply route' : tile.hasRailroad ? 'Railroad / 1/6 move along track' : 'Road / 1/2 move');
    if (tile.ownerCivId) {
      const owner = this.state.civs.find(c => c.id === tile.ownerCivId);
      details.push((CIVS_BY_ID[owner?.templateId ?? '']?.name ?? 'Barbarians') + ' territory');
    }

    const forces = new Map<string, number>();
    let foreignUnit = false;
    if (visible) {
      for (const unit of Object.values(this.state.units)) {
        if (unit.transportId || unit.pos.x !== picked.x || unit.pos.y !== picked.y) continue;
        if (unit.ownerCivId !== human.id) foreignUnit = true;
        const owner = unitAllegiance(this.state, human.id, unit.ownerCivId);
        const unitName = UNITS_BY_ID[unit.typeId]!.name + (unit.isArmy ? ' Army' : '');
        const stance = unit.ownerCivId === human.id ? 'Yours' : owner.stance;
        const label = owner.name + ' · ' + unitName + ' · ' + stance;
        forces.set(label, (forces.get(label) ?? 0) + 1);
      }
    }

    const city = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
    const yields = tileYields(tile, human, city?.ownerCivId === human.id ? city : undefined);
    const hoveredCombat = selectedUnit && (foreignUnit || attack || (defense && defense.owner !== human.id)) ? this.combatReadout(selectedUnit.id, picked, attack) : null;
    if (attack && hoveredCombat) this.pinnedCombat = hoveredCombat;
    this.callbacks.onCombat?.(hoveredCombat ?? this.pinnedCombat, !!hoveredCombat);
    this.callbacks.onHover?.({
      x: picked.x,
      y: picked.y,
      terrain: tile.terrain,
      terrainName: terrainDef?.name ?? tile.terrain,
      ...yields,
      forces: [...forces].map(([label, count]) => count > 1 ? label + ' ×' + count : label).join('\n'),
      featureText: details.length > 0 ? details.join(' / ') : null,
    });
  }

  private clearRoute() {
    this.pathLabel.visible = false;
    this.app.canvas.removeAttribute('aria-description');
    this.pathGraphic.clear();
    for (const marker of this.pathMarkers.removeChildren()) marker.destroy();
  }

  private drawRoute(unit: Unit, destinationX: number, {path, turns, attack, estimate, shot, boardShip, swap}: {path: GridCoord[]; turns: number[]; attack: boolean; estimate: boolean; shot?: boolean; boardShip?: Unit; swap?: boolean}) {
    let column = destinationX;
    const points = [unit.pos, ...path].reverse().map(step => {
      column = nearestColumn(step.x, column, this.state.map.width);
      const { sx, sy } = gridToIso(column, step.y);
      return { x: sx, y: sy + TILE_H / 2 };
    }).reverse();
    const mark = (name: string, x: number, y: number, size: number) => {
      const sprite = new Sprite(this.tactical.textures[name + '.png']);
      sprite.anchor.set(0.5);
      sprite.setSize(size, size);
      sprite.position.set(x, y);
      this.pathMarkers.addChild(sprite);
    };
    for (let i = 0; i < path.length; i++) {
      const a = points[i]!,
        b = points[i + 1]!;
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const point = (t: number) => {
        const bend = 0.11 * t * (1 - t);
        return { x: a.x + dx * t - dy * bend, y: a.y + dy * t + dx * bend };
      };
      for (let d = 0; d < length; d += 10) {
        const start = point(d / length),
          end = point(Math.min(1, (d + 6) / length));
        this.pathGraphic.moveTo(start.x, start.y).lineTo(end.x, end.y);
      }
      const mid = point(0.5);
      if (i + 1 < path.length && turns[i] !== turns[i + 1]) {
        const stop = new Text({text: 'Turn ' + (this.state.turn + turns[i]! - 1), style: this.pathLabel.style, resolution: this.textResolution});
        stop.anchor.set(.5, 1);
        stop.position.set(b.x, b.y - 4);
        this.pathMarkers.addChild(stop);
      }
      if (!shot) mark(turns[i] === 1 ? 'path_dot_turn' : 'path_dot_far', mid.x, mid.y, 13);
    }
    this.pathGraphic.stroke({ color: 0x3a2818, alpha: 0.65, width: 2 });
    const dest = points[points.length - 1]!;
    const later = turns[turns.length - 1]! - 1;
    const eta = later === 0 ? 'This turn' : later === 1 ? 'Next turn' : 'In ' + later + ' turns';
    this.pathLabel.text = boardShip ? 'Board ' + UNITS_BY_ID[boardShip.typeId]!.name :
      swap ? 'Swap places' :
      shot ? 'Shoot from here' : attack ? 'Attack this turn' : estimate ? eta + ' (est.)' : eta;
    if (!boardShip && !swap && !attack && !estimate && UNITS_BY_ID[unit.typeId]!.domain === 'land') {
      const from = path.at(-2) ?? unit.pos, to = path.at(-1)!;
      const terrainAt = (p: GridCoord) => this.state.map.tiles[getTileIndex(p.x,p.y,this.state.map.width)]!.terrain;
      if (terrainAt(to) === 'coast' && terrainAt(from) !== 'coast') this.pathLabel.text = 'Embark · ' + eta;
      if (terrainAt(from) === 'coast' && terrainAt(to) !== 'coast') this.pathLabel.text = 'Land · ' + eta;
    }
    this.pathLabel.position.set(dest.x, dest.y - 17);
    this.pathLabel.visible = true;
    this.app.canvas.setAttribute('aria-description', this.pathLabel.text);
    mark(attack ? 'path_dest_attack' : 'path_dest_move', dest.x, dest.y, 34);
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

  private updateResourceTip(screenX: number, screenY: number) {
    const tip = this.resourceTip;
    const x = (screenX - this.world.x) / this.zoom, y = (screenY - this.world.y) / this.zoom;
    const stamp = this.resourceIcons.visible && this.hoverPoint && !this.isDragging && !this.isRightPreview &&
      this.resourceStamps.find(s => Math.abs(s.x - x) <= resourceStampRadius && Math.abs(s.y - y) <= resourceStampRadius);
    if (!stamp) {
      tip.hidden = true;
      return;
    }
    const changed = tip.textContent !== stamp.name || tip.hidden;
    if (tip.textContent !== stamp.name) tip.textContent = stamp.name;
    if (tip.hidden) tip.hidden = false;
    const rect = this.app.canvas.getBoundingClientRect();
    if (changed || !this.tipWidth) {
      this.tipWidth = tip.offsetWidth;
      this.tipHeight = tip.offsetHeight;
    }
    const cx = rect.left + this.world.x + stamp.x * this.zoom;
    const cy = rect.top + this.world.y + stamp.y * this.zoom;
    const gap = resourceStampRadius * this.zoom + 4;
    tip.style.left = Math.max(4, Math.min(innerWidth - this.tipWidth - 4, cx - this.tipWidth / 2)) + 'px';
    tip.style.top = (cy - gap - this.tipHeight >= 4 ? cy - gap - this.tipHeight : cy + gap) + 'px';
  }

  private renderVisibleWindow(force: boolean): void {
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    this.callbacks.onViewport?.({
      left: -this.world.x / this.zoom,
      top: -this.world.y / this.zoom,
      width: w / this.zoom,
      height: h / this.zoom,
    });
    if (this.strategic !== this.camera.strategic) {
      this.strategic = this.camera.strategic;
      force = true;
    }
    const scale = this.strategic ? 'strategic' : 'local';
    if (this.app.canvas.dataset.mapScale !== scale) this.app.canvas.dataset.mapScale = scale;
    const corners = [
      isoToGrid((0 - this.world.x) / this.zoom, (0 - this.world.y) / this.zoom),
      isoToGrid((w - this.world.x) / this.zoom, (0 - this.world.y) / this.zoom),
      isoToGrid((0 - this.world.x) / this.zoom, (h - this.world.y) / this.zoom),
      isoToGrid((w - this.world.x) / this.zoom, (h - this.world.y) / this.zoom),
    ];

    const firstColumn = Math.min(...corners.map(c => c.x));
    const lastColumn = Math.max(...corners.map(c => c.x));
    const firstRow = Math.max(0, Math.min(...corners.map((c) => c.y)));
    const lastRow = Math.min(this.state.map.height - 1, Math.max(...corners.map((c) => c.y)));
    // Keep a 4-tile pan buffer so gentle camera motion does not rebuild map geometry every tile step.
    const rb = this.renderedBounds;
    if (
      !force &&
      rb &&
      firstColumn - 1 >= rb.minGx &&
      lastColumn + 1 <= rb.maxGx &&
      (firstRow === 0 || firstRow - 1 >= rb.minGy) &&
      (lastRow === this.state.map.height - 1 || lastRow + 1 <= rb.maxGy)
    ) {
      if (this.labelZoom !== this.zoom) this.placeUnitLabels();
      return;
    }
    // Even offscreen padding must not create duplicate units, labels or animation targets.
    const bandStart = Math.floor((firstColumn + lastColumn + 1 - this.state.map.width) / 2);
    const minGx = Math.max(firstColumn - 4, bandStart);
    const maxGx = Math.min(lastColumn + 4, bandStart + this.state.map.width - 1);
    const minGy = Math.max(0, firstRow - 4);
    const maxGy = Math.min(this.state.map.height - 1, lastRow + 4);

    const bounds = [minGx, maxGx, minGy, maxGy].join(',');
    if (!force && bounds === this.windowKey) {
      if (this.labelZoom !== this.zoom) this.placeUnitLabels();
      return;
    }
    this.windowKey = bounds;
    this.renderedBounds = { minGx, maxGx, minGy, maxGy };
    const humanCiv = this.state.civs.find((c) => c.isHuman) ?? this.state.civs[0]!;
    const selected = this.selectedUnitId ? this.state.units[this.selectedUnitId] : undefined;
    const markedId = selected?.transportId ?? selected?.id;
    const raceLabels = new Map<string, string>();
    if (this.strategic) for (const race of rivalDeadlines(this.state, humanCiv, true)) {
      if (!race.location || race.turn === undefined) continue;
      const { x, y } = race.location.pos;
      const key = x + ',' + y;
      const label = (race.path === 'tech' ? 'Ship' : 'Bank') + ' · T' + race.turn;
      raceLabels.set(key, [raceLabels.get(key), label].filter(Boolean).join(' / '));
    }
    const survey=this.state.cities[this.loyaltyCityId];
    this.loyaltyOverlay.draw(this.state,survey && knowsCity(humanCiv,survey,this.state.map.width) ? survey : undefined,
      survey ? nearestColumn(survey.pos.x,(minGx+maxGx)/2,this.state.map.width) : 0);

    const activeTileKeys = new Set<string>();
    const markedRows = new Set<string>();
    this.roadArt.clear();
    const { tiles, width, height } = this.state.map;
    const knownTile = (x: number, y: number) => {
      if (y < 0 || y >= height ||
          getTileVisibility(humanCiv, x, y, width) === 'UNEXPLORED') return undefined;
      return tiles[getTileIndex(x, y, width)];
    };
    const west = Math.floor(minGx / width) * width;
    const east = (Math.floor(maxGx / width) + 1) * width;
    const chartWidth = ((east - west + height) * TILE_W) / 2;
    const chartHeight = ((east - west + height) * TILE_H) / 2;
    const chartLeft = (west - height) * TILE_W / 2;
    if (this.chart.width !== chartWidth || this.chart.x !== chartLeft) {
      const corners = [
        gridToIso(west, 0),
        gridToIso(east, 0),
        gridToIso(east, height),
        gridToIso(west, height),
      ];
      const outline = corners.flatMap((p) => [p.sx, p.sy]);
      this.chartBounds.clear().poly(outline).fill(0xffffff);
      this.cloudMask.clear().poly(outline).fill(0xffffff);
      // Each shared edge is inked once. The existing frame supplies the perimeter.
      const grid = this.tileGrid.clear();
      for (let x = west; x < east; x++) {
        const start = gridToIso(x, 0), end = gridToIso(x, height);
        grid.moveTo(start.sx, start.sy).lineTo(end.sx, end.sy);
      }
      for (let y = 1; y < height; y++) {
        const start = gridToIso(west, y), end = gridToIso(east, y);
        grid.moveTo(start.sx, start.sy).lineTo(end.sx, end.sy);
      }
      grid.stroke({ color: 0x463322, width: 1, alpha: 0.24 });
      this.mapFrame.clear();
      for (const [color, weight] of [[0x332f26, 11], [0xba9a64, 6], [0x564839, 2]] as const) {
        for (const y of [0, height]) {
          const a = gridToIso(west, y), b = gridToIso(east, y);
          this.mapFrame.moveTo(a.sx, a.sy).lineTo(b.sx, b.sy);
        }
        this.mapFrame.stroke({ color, width: weight });
      }
      this.chart.tileScale.set(1680 / this.chart.texture.width);
      this.chart.position.set(chartLeft, west * TILE_H / 2);
      this.chart.tilePosition.set(-chartLeft, -west * TILE_H / 2);
      this.chart.setSize(chartWidth, chartHeight);
    }
    const activePinKeys = new Set<string>();
    const activeCityKeys = new Set<string>();
    const activeUnitKeys = new Set<string>();

    const citiesByCoord = new Map<string, City>();
    const carts = new Map<number, string[]>();
    for (const city of Object.values(this.state.cities)) {
      if (knowsCity(humanCiv, city, width)) citiesByCoord.set(`${city.pos.x},${city.pos.y}`, city);
      for (const route of city.tradeRoutes ?? []) {
        const index = caravanTile(route);
        const here = tiles[index]!;
        if (city.ownerCivId !== humanCiv.id && getTileVisibility(humanCiv, here.x, here.y, width) !== 'VISIBLE') continue;
        if (caravanService(this.state,city.ownerCivId,route.path).train) continue;
        const next = caravanTile(route, (route.step + 1) % (2 * (route.path.length - 1)));
        const direction = roadDirection(this.state, index, next);
        if (direction < 0) continue;
        const [dx, dy] = ROAD_DIRECTIONS[direction]!;
        const group = carts.get(index) ?? [];
        group.push('trade_cart_' + (dx >= dy ? 'ne' : 'nw') + '.png');
        carts.set(index, group);
      }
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
    const activeRelief = new Set<string>();
    this.atmosphere.land.length =
      this.atmosphere.coast.length =
      this.atmosphere.chimneys.length =
        0;
    this.atmosphere.water.length = 0;
    this.atmosphere.deepWater.length = 0;
    const maskOrigin = gridToIso(minGx, minGy);
    this.sea.clip.position.set(maskOrigin.sx, maskOrigin.sy - .2);
    this.roadWaterMask.position.copyFrom(this.sea.clip.position);
    const waterMask = this.sea.beginMask(maxGx - minGx + 1, maxGy - minGy + 1);
    this.atmosphere.terrainWildlife.sites.clear();
    this.borderCasing.clear();
    this.borderInk.clear();
    for (const marks of this.groundMarks.values()) marks.clear();
    this.yields.clear();
    this.resourceIcons.clear();
    this.resourceStamps.length = 0;
    this.selectionRing.visible = false;

    const destination = this.guideDestination;
    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let displayX = minGx; displayX <= maxGx; displayX++) {
        const gx = wrapX(displayX, width);
        const tile = this.state.map.tiles[getTileIndex(gx, gy, this.state.map.width)]!;
        const vis = getTileVisibility(humanCiv, gx, gy, this.state.map.width);
        const { sx, sy } = gridToIso(displayX, gy);
        const key = `${displayX},${gy}`;
        if (vis === 'UNEXPLORED') continue;
        activeTileKeys.add(key);
        const coordKey = `${gx},${gy}`;
        const city = citiesByCoord.get(coordKey);
        const terrain = tile.terrain;
        const water = terrain === 'coast' || terrain === 'ocean';
        const neighbors: TerrainType[] = [];
        let unexplored = 0, rivers = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            rivers *= 16;
            const nx = wrapX(gx + dx, width),
              ny = gy + dy;
            if (
              ny < 0 ||
              ny >= height ||
              getTileVisibility(humanCiv, nx, ny, width) === 'UNEXPLORED'
            ) {
              if (ny >= 0 && ny < height)
                unexplored |= 1 << neighbors.length;
              neighbors.push(terrain);
            } else {
              const neighbor = tiles[ny * width + nx]!;
              neighbors.push(neighbor.terrain);
              if (neighbor.hasRiver) rivers += neighbor.riverEdges & 15;
            }
          }
        const texture = this.ground.tile(gx, gy, width, neighbors, unexplored, rivers);
        if (this.ground.paintWaterMask(waterMask, gx, gy, width, displayX - minGx, gy - minGy)) this.sea.hasWater = true;
        let tileSprite = this.tileSprites.get(key);
        if (!tileSprite) {
          tileSprite = this.groundLayer.addChild(new Sprite(texture));
          // Overlap subpixel antialiasing at the join between adjacent quads.
          const halfW = (TILE_W / 2 + 0.4) / GROUND_SAMPLES;
          const halfH = (TILE_H / 2 + 0.2) / GROUND_SAMPLES;
          tileSprite.setFromMatrix(new Matrix(halfW, halfH, -halfW, halfH, sx, sy - 0.2));
          this.tileSprites.set(key, tileSprite);
        }
        tileSprite.texture = texture;
        const row = displayX + gy;
        tileSprite.zIndex = row;
        tileSprite.tint = vis === 'EXPLORED' ? 0xc7b99e : 0xffffff;

        const variant = this.variants[gy * width + gx]!;
        const resource = this.revealedResource(tile);
        const links = visibleRoadLinks(tile, knownTile);
        const sites: string[] = [];
        if (!city) {
          if (tile.hasRuins) sites.push(ruinFrames[tileArtHash(gx, gy, this.state.seed) % ruinFrames.length]!);
          if (tile.hasVillage) sites.push('village');
          if (tile.hasBarbarianCamp) sites.push('barbarian_camp');
          if (tile.improvement === 'pasture' && terrain === 'tundra') sites.push('tundra_pasture');
          else if (tile.improvement === 'trading_post' && water) sites.push('trading_barge');
          else if (tile.improvement) sites.push(tile.improvement);
          if (resource) sites.push(water && resource.id === 'oil' ? 'offshore_oil' : resource.id);
        }
        const shoulder = links && !city && (isRelief(terrain) || sites.length)
          ? roadShoulder(links, variant) : undefined;
        const woodland = terrain === 'forest' && (!!shoulder || tile.hasRiver || sites.length > 0);
        // Work in tile-local coordinates so each wrapped copy uses the same clearing.
        const side = (tileArtHash(gx, gy, this.state.seed) & 1) ? 1 : -1;
        // Choose the near shoulder so the trees can recede behind the painting.
        const clearingX = shoulder ? (shoulder.y < 0 ? -shoulder.x : shoulder.x) : (isRelief(terrain) ? 16 : 5) * side;
        const clearingY = shoulder ? Math.abs(shoulder.y) : isRelief(terrain) ? 8 : 2;
        let branches = 0;
        if (links) {
          // Keep a mountain supply spur at the toe, and take the low side of a hill.
          const bank = terrain === 'mountain' ? .85 : terrain === 'hills' ? .58 : variant % 2 ? .33 : -.29;
          const bendX = city ? 0 : shoulder && isRelief(terrain) ? shoulder.x * bank : 4 * Math.sin(gx * 3 + gy);
          const bendY = city ? 0 : shoulder && isRelief(terrain) ? shoulder.y * bank : 2.8 * Math.cos(gx - gy * 3);
          branches = this.roadArt.draw(gy * width + gx, sx, sy + TILE_H / 2, links, bendX, bendY, vis === 'EXPLORED', !!tile.hasRailroad, terrain);
        }

        if (isRelief(terrain) && !city) {
          // A site opens a glade. Keep its canopy behind the site and the lane.
          const stands = woodland && shoulder && !sites.length ? 2 : 1;
          for (let i = 0; i < stands; i++) {
            const reliefKey = i ? key + '/bank' : key;
            activeRelief.add(reliefKey);
            const artName = woodland ? `roadside_${(variant + i * 3) % 6}` : `${terrain}_${variant}`;
            const art = this.features.textures[artName + '.png']!;
            let relief = this.reliefSprites.get(reliefKey);
            if (!relief) {
              relief = this.world.addChild(new Sprite(art));
              relief.anchor.set(0.5);
              this.reliefSprites.set(reliefKey, relief);
            }
            let scale = shoulder ? .83 : 1;
            let offsetX = -.37 * (shoulder?.x ?? 0), offsetY = -.37 * (shoulder?.y ?? 0);
            if (sites.length > 1) {
              scale = woodland ? .57 : .66;
              offsetX = .25 * clearingX;
              offsetY = -13;
            } else if (sites.length) {
              scale = woodland ? .72 : .78;
              offsetX = -.76 * clearingX;
              offsetY = -.52 * clearingY - 4;
            } else if (woodland && shoulder) {
              scale = branches >= 3 ? .59 : i ? .67 : .8;
              const bank = branches >= 3 ? (i ? 1 : -1) : i ? .78 : -.44;
              offsetX = bank * shoulder.x;
              offsetY = bank * shoulder.y;
            } else if (tile.hasRiver && !shoulder) {
              const bank = riverBanks[tile.riverEdges & 15]!;
              scale = .62;
              offsetX = bank.x;
              offsetY = bank.y;
            }
            // Keep the painting's base inside its own diamond, whatever bank or clearing it was moved to.
            ({ x: offsetX, y: offsetY } = fitRelief(scale, offsetX, offsetY));
            relief.texture = art;
            relief.setSize(TILE_W * scale, TILE_H * scale);
            relief.position.set(sx + offsetX, sy + TILE_H / 2 + offsetY);
            relief.zIndex = row * 10;
            relief.tint = tileSprite.tint;
          }
        }
        const unitsHere = (unitsByCoord.get(coordKey) ?? []).filter(
          (u) => u.ownerCivId === humanCiv.id || vis === 'VISIBLE',
        );
        // Batch ground markings by isometric row so they sit on the tile that
        // owns them and nearer tree crowns can still cover the row behind.
        const reach = this.reachable.get(coordKey);
        const siteHint = this.settleSites.get(coordKey);
        let marks: Graphics | undefined;
        if (tile.ownerCivId || reach || siteHint || tile.hasRuins || tile.hasVillage) {
          const rowKey = String(row);
          markedRows.add(rowKey);
          marks = this.groundMarks.get(rowKey);
          if (!marks) {
            marks = this.world.addChild(new Graphics());
            marks.zIndex = row * 10 + 0.5;
            this.groundMarks.set(rowKey, marks);
          }
        }
        if (vis === 'VISIBLE') {
          const point = { x: sx, y: sy + TILE_H / 2 };
          if (water && !unitsHere.length && !city) {
            this.atmosphere.water.push(point);
            if (terrain === 'ocean') this.atmosphere.deepWater.push(point);
          }
          if (tile.terrain === 'coast') this.atmosphere.coast.push(point);
          if (!water) this.atmosphere.land.push(point);
          const species = wildlifeByTerrain[terrain];
          if (species && !city && !unitsHere.length && !resource && !tile.improvement && !tile.hasRuins && !tile.hasBarbarianCamp && !tile.hasVillage) {
            this.atmosphere.terrainWildlife.sites.set(gy * width + gx, { ...point, species });
          }
        }
        // Cultural territory borders
        if (marks && tile.ownerCivId) {
          const borderColor = this.civColor(tile.ownerCivId);
          marks
            .moveTo(sx, sy)
            .lineTo(sx + TILE_W / 2, sy + TILE_H / 2)
            .lineTo(sx, sy + TILE_H)
            .lineTo(sx - TILE_W / 2, sy + TILE_H / 2)
            .closePath()
            .fill({ color: borderColor, alpha: this.strategic ? 0.22 : 0.12 });

          for (const [dx, dy, , x1, y1, x2, y2] of tileEdges) {
            const ny = gy + dy;
            const neighbor = knownTile(gx + dx, ny);
            // A survey ends at uncharted land. Only the north and south map edges are certain.
            if (!neighbor && ny >= 0 && ny < height) continue;
            const internal = neighbor?.ownerCivId === tile.ownerCivId;
            if (
              internal &&
              (!neighbor?.ownerCityId ||
                !tile.ownerCityId ||
                neighbor.ownerCityId === tile.ownerCityId)
            )
              continue;
            const shared = Boolean(neighbor?.ownerCivId);
            // Adjacent jurisdictions share one keyline. Rival colors run
            // down their own side, with each outer map edge inked in full.
            if (!shared || dx + dy > 0) {
              this.borderCasing
                .moveTo(sx + x1, sy + y1)
                .lineTo(sx + x2, sy + y2)
                .stroke({ color: 0x382b20, width: internal ? 3 : shared ? 6 : 4.5, cap: 'round' });
            }
            // Edges wind clockwise, so the engraved side always faces the city that owns the tile.
            const edgeX = x2 - x1, edgeY = y2 - y1;
            const length = Math.hypot(edgeX, edgeY);
            const ux = edgeX / length, uy = edgeY / length;
            const ruleInset = shared && !internal ? 2 : 0.7;
            const ruleHeight = internal ? 6 : 10;
            this.borderCasing
              .setTransform(ux, uy, -uy, ux, sx + x1, sy + y1)
              .texture(this.territoryRule, 0xffffff, 0, ruleInset, length, ruleHeight)
              .resetTransform();
            if (internal && dx + dy < 0) continue;
            const inset = shared && !internal ? 1.25 / Math.sqrt(5) : 0;
            const bx = sx - (dx - dy) * inset;
            const by = sy - (dx + dy) * 2 * inset;
            this.borderInk
              .moveTo(bx + x1, by + y1)
              .lineTo(bx + x2, by + y2)
              .stroke({
                color: internal ? 0xefd3a3 : borderColor,
                width: internal ? 1.8 : 2.6,
                cap: 'round',
              });
          }
        }

        let resourceSide = 0;
        if (this.resourceIcons.visible && resource) {
          // A city one row north hangs its name ribbon over this tile's right shoulder.
          resourceSide = citiesByCoord.has(`${gx},${gy - 1}`) ? -1 : 1;
          const belowRibbon = citiesByCoord.has(`${wrapX(gx - 1, width)},${gy - 1}`);
          const x = sx + resourceSide * TILE_W / 4, y = sy + TILE_H / 2 + (belowRibbon ? 6 : 0);
          const fresh = isNewResource(this.state, humanCiv.id, resource.id);
          this.resourceStamps.push({x, y, name: resourceSummary(this.state, humanCiv.id, resource.id)});
          this.resourceIcons.texture(this.resourceSheet.textures[resource.id]!, 0xffffff,
            x - resourceStampRadius, y - resourceStampRadius, resourceStampRadius * 2, resourceStampRadius * 2);
          if (fresh) {
            // A gold spark on a luxury or strategic resource the empire does not have yet.
            const kx = x + resourceStampRadius * .78, ky = y - resourceStampRadius * .78;
            this.resourceIcons.star(kx, ky, 4, 5.5, 2.4).fill({color: 0xffd65a}).stroke({color: 0x3b2a14, width: 1.2});
          }
        }
        if (this.yields.visible) {
          const ownerCity = tile.ownerCityId ? this.state.cities[tile.ownerCityId] : undefined;
          const amounts = tileYields(tile, humanCiv, ownerCity?.ownerCivId === humanCiv.id ? ownerCity : undefined);
          this.yields.drawTile(amounts, sx - 11 * resourceSide, sy + TILE_H * (city ? .35 : .69), resourceSide ? 56 : 80);
        }

        if (marks && reach && (!reach.isAttackTarget || (vis === 'VISIBLE' && this.moveMode !== 'unit'))) {
          const attack = reach.isAttackTarget;
          const swap = !!reach.isSwap;
          const wash = this.tactical.textures[attack ? 'range-attack.png' : 'range-move.png']!;
          // The two columns of this transform are the tile's SE and SW edges.
          marks.setTransform(TILE_W / 2, TILE_H / 2, -TILE_W / 2, TILE_H / 2, sx, sy)
            .setFillStyle({alpha: attack ? .72 : 1})
            .texture(wash, attack ? 0xefaf96 : swap ? 0xf7dca0 : 0xc2edff, 0, 0, 1, 1)
            .resetTransform();
          if (!attack) {
            marks.setTransform(1, 0, 0, 1, sx, sy + TILE_H / 2)
              .path(moveCorners).stroke({color: 0x294953, width: 3.6, cap: 'round', join: 'round'})
              .path(moveCorners).stroke({color: 0xc6e6db, width: 1.7, cap: 'round', join: 'round'})
              .resetTransform();
          }
          if (destination?.x === gx && destination.y === gy) {
            const diamond = [sx,sy+4,sx+TILE_W/2-8,sy+TILE_H/2,sx,sy+TILE_H-4,sx-TILE_W/2+8,sy+TILE_H/2];
            marks.poly(diamond).stroke({color: 0x344f46, width: 5}).poly(diamond).stroke({color: 0xffe19a, width: 2.5});
          }
        }

        if (marks && siteHint) {
          // A suggested city site: an inked survey diamond and a pennant badge at the tile's centre.
          const inset = [sx, sy + 9, sx + TILE_W / 2 - 16, sy + TILE_H / 2, sx, sy + TILE_H - 9, sx - TILE_W / 2 + 16, sy + TILE_H / 2];
          const cx = sx, cy = sy + TILE_H / 2;
          marks.poly(inset).stroke({color: 0x3b2a14, width: 4, alpha: .55}).poly(inset).stroke({color: siteHint.rank === 1 ? 0xffd77a : 0xf3e4bf, width: 2});
          marks.circle(cx, cy, 9).fill({color: 0xf3e4bf}).stroke({color: 0x3b2a14, width: 2});
          marks.moveTo(cx - 2.5, cy + 5).lineTo(cx - 2.5, cy - 5).stroke({color: 0x3b2a14, width: 1.6})
            .poly([cx - 2.5, cy - 5, cx + 5, cy - 2.5, cx - 2.5, cy]).fill({color: siteHint.rank === 1 ? 0xb03a2e : 0x5b6f4f});
        }

        const convoy = carts.get(gy * width + gx) ?? [];
        convoy.slice(0, 2).forEach((frame, index) => {
          const spriteKey = key + '/caravan/' + index;
          activePinKeys.add(spriteKey);
          const texture = this.caravanTextures[frame]!;
          let cart = this.landmarkSprites.get(spriteKey);
          if (!cart) {
            cart = this.actors.addChild(new Sprite(texture));
            cart.anchor.set(.5, .76);
            this.landmarkSprites.set(spriteKey, cart);
          }
          cart.texture = texture;
          const offset = city || unitsHere.length || convoy.length > 1 ? (index ? 28 : -28) : 0;
          cart.scale.set(44 / texture.orig.width);
          cart.position.set(sx + offset, sy + TILE_H * .74);
          cart.zIndex = row * 10 + 5.25;
        });
        const railField = links && tile.hasRailroad && sites.includes('farm')
          ? this.roadArt.fieldPlots(gy * width + gx, sx, sy + TILE_H / 2) : undefined;
        sites.forEach((name, index) => {
          const texture = this.siteTextures[name]!;
          const spriteKey = key + '/' + index;
          activePinKeys.add(spriteKey);
          let sprite = this.landmarkSprites.get(spriteKey);
          if (!sprite) {
            sprite = this.world.addChild(new Sprite(texture));
            sprite.anchor.set(.5, .76);
            this.landmarkSprites.set(spriteKey, sprite);
          }
          sprite.texture = texture;
          // Paired subjects share a footprint, e.g. ore beside the mine mouth.
          const paired = sites.length > 1;
          const isResource = !!resource && index === sites.length - 1;
          const spread = sites.length > 2 ? 13 : 17;
          const column = paired ? (index % 2 ? 1 : -1) : 0;
          const plot = name === 'farm' ? railField?.field : isResource ? railField?.resource : undefined;
          const offsetX = plot?.x ?? ((paired ? clearingX * .42 : clearingX) + column * spread);
          // Leave the painted resource visible below the round map marker on the same shoulder.
          const markerClearance = paired && isResource && resourceSide === column ? 6 : 0;
          const offsetY = plot ? plot.y + 4 : paired ? 8 + column * 3 + Math.floor(index / 2) * 9 + markerClearance : clearingY;
          // A shoal and an oil slick have open water between their painted marks.
          const resourceWidth = (paired ? 35 : 51) * (water ? 1.2 : 1);
          const fullWidth = isResource ? resourceWidth : paired ? 45 : 60;
          const width = plot ? Math.min(fullWidth, Math.max(29, Math.sqrt(plot.gap) * 1.65)) : fullWidth;
          sprite.scale.set(width * (unitsHere.length ? .84 : 1) / texture.orig.width);
          // Occupied sites still show beside the unit's feet.
          const flank = unitsHere.length && !paired && !plot ? (offsetX < 0 ? -13 : 13) : 0;
          sprite.position.set(sx + offsetX + flank, sy + TILE_H / 2 + offsetY);
          if (marks && (ruinFrames.includes(name) || name === 'village')) {
            // Plant the survey pennant behind the painting on the same isometric row.
            const x = sprite.x - sprite.width * .32, y = sprite.y - sprite.height * .50;
            marks.moveTo(x, y + 7).lineTo(x - 1, y - 13)
              .stroke({width: 1.4, color: 0x53432d, cap: 'round'})
              .poly([x - 1, y - 13, x + 4, y - 12, x + 11, y - 13, x + 6, y - 8, x - .6, y - 7.5])
              .fill(vis === 'EXPLORED' ? 0x956858 : 0xb24b32).stroke({width: .9, color: 0x64412e})
              .moveTo(x, y - 12).lineTo(x + 4, y - 11.3).stroke({width: .8, color: 0xf3d7a1});
          }
          sprite.tint = vis === 'EXPLORED' ? Color.shared.setValue(siteLight[terrain]).multiply(tileSprite.tint).toNumber() : siteLight[terrain];
          sprite.zIndex = row * 10 + 1 + offsetY / TILE_H;
        });

        if (city) {
          activeCityKeys.add(key);
          const era = this.state.civs.find((c) => c.id === city.ownerCivId)!.era;
          const small = !city.isCapital && city.population < 3;
          const alternate = tileArtHash(gx, gy, this.state.seed) % 2;
          const frame = `city_era_${era}${small ? '_town' : ''}${alternate ? '_b' : ''}.png`;
          const cityTexture = this.citySheet.textures[frame]!;
          const layout = this.citySheet.data.frames[frame]!;
          let citySprite = this.citySprites.get(key);
          if (!citySprite) {
            citySprite = new Sprite(cityTexture);
            this.citySprites.set(key, citySprite);
            this.actors.addChild(citySprite);
          }
          citySprite.texture = cityTexture;
          citySprite.anchor.copyFrom(cityTexture.defaultAnchor!);
          // The frame's diamond encloses its ink along both isometric axes.
          citySprite.scale.set(TILE_W * (small ? 0.79 : 0.94) / layout.diamondWidth);
          citySprite.position.set(sx, sy + TILE_H / 2);
          citySprite.tint = vis === 'EXPLORED' ? 0xb8a68e : 0xffffff;
          citySprite.zIndex = row * 10 + 3;
          if (vis === 'VISIBLE') {
            const { chimney } = layout;
            this.atmosphere.chimneys.push({
              x: citySprite.x + (chimney.x - citySprite.anchor.x * cityTexture.orig.width) * citySprite.scale.x,
              y: citySprite.y + (chimney.y - citySprite.anchor.y * cityTexture.orig.height) * citySprite.scale.y,
              tile: city.pos,
            });
          }

          const activeItem = city.productionQueue[0];
          if (this.lossCacheState !== this.state) {
            this.lossCacheState = this.state;
            this.lossCache.clear();
          }
          let loss = 0;
          if (city.ownerCivId === humanCiv.id) {
            const cached = this.lossCache.get(city.id);
            loss = cached ?? cityOutlook(this.state, city).loss;
            if (cached === undefined) this.lossCache.set(city.id, loss);
          } else if (vis === 'VISIBLE' && city.loyalty < 100) {
            loss = city.loyaltyLoss ?? 0;
          }
          const deadline = raceLabels.get(coordKey);
          const hostedBranches: { ownerId: string; open: boolean }[] = [];
          if (city.isCapital) {
            for (const [dKey, pair] of Object.entries(this.state.diplomacy)) {
              if (!pair.branches || !dKey.split('/').includes(city.ownerCivId)) continue;
              for (const [ownerId, b] of Object.entries(pair.branches)) {
                if (ownerId !== city.ownerCivId) hostedBranches.push({ ownerId, open: b.status === 'open' });
              }
            }
            hostedBranches.sort((a, b) => a.ownerId.localeCompare(b.ownerId));
          }
          const branchSig = hostedBranches.map((b) => `${b.ownerId}:${b.open ? 1 : 0}`).join(',');
          const sig = `${this.strategic}:${deadline ?? ''}:${branchSig}:${city.ownerCivId}:${city.loyalty}:${loss}:${city.name}:${city.population}:${city.productionProgress}:${activeItem?.id ?? ''}`;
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
            if (deadline || (loss && !this.strategic)) {
              const turns = Math.ceil(city.loyalty / loss);
              const warning = new Text({
                resolution: this.textResolution,
                text: deadline || 'Loyalty falling · ' + turns + (turns === 1 ? ' turn' : ' turns'),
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

            const color = this.civColor(city.ownerCivId);
            const popTxt = new Text({
              resolution: this.textResolution,
              text: String(city.population),
              style: {
                fontFamily: ['Source Sans 3 Variable', 'Georgia', 'serif'],
                fontSize: 13,
                fill: 0xfff3d5,
                fontWeight: 'bold',
              },
            });
            popTxt.anchor.set(0.5);

            const nameTxt = new Text({
              resolution: this.textResolution,
              text: city.name,
              style: {
                fontFamily: ['Cinzel Variable', 'Georgia', 'serif'],
                fontSize: 12,
                fill: 0x241910,
                fontWeight: 'bold',
              },
            });
            nameTxt.anchor.set(0, 0.5);
            const badgeWidth = Math.max(25, popTxt.width / 0.68);
            // Keep glyph proportions intact and extend the paper between its folded ends.
            if (nameTxt.width > 164) {
              const letters = Array.from(city.name);
              let count = Math.floor((letters.length * 164) / nameTxt.width);
              do {
                nameTxt.text = letters.slice(0, count--).join('') + '…';
              } while (nameTxt.width > 164 && count > 0);
            }
            const paperScale = 0.18;
            const ribbon = new NineSliceSprite({
              texture: this.chrome[0]!,
              anchor: 0.5,
              leftWidth: 152,
              rightWidth: 152,
              topHeight: 0,
              bottomHeight: 0,
              width: Math.max(96, nameTxt.width + badgeWidth + 47) / paperScale,
              height: this.chrome[0]!.orig.height,
            });
            ribbon.scale.set(paperScale);
            banner.addChildAt(ribbon, 0);
            if (hostedBranches.length && this.chrome[6]) {
              const markerTex = this.chrome[6];
              const step = 18;
              const startX = -((hostedBranches.length - 1) * step) / 2;
              for (const [idx, b] of hostedBranches.entries()) {
                const badge = new Sprite(markerTex);
                badge.anchor.set(0.5);
                badge.scale.set(16 / Math.max(markerTex.orig.width, markerTex.orig.height));
                badge.tint = this.civColor(b.ownerId);
                badge.alpha = b.open ? 1 : 0.65;
                badge.position.set(startX + idx * step, -20);
                banner.addChild(badge);
              }
            }
            const left = -(badgeWidth + 3 + nameTxt.width) / 2;
            // The seal and its owner-colored ribbons share an anchor at the center of the enamel.
            for (const [texture, tint] of [
              [this.chrome[3]!, 0xffffff],
              [this.chrome[4]!, color],
            ] as const) {
              const seal = new Sprite(texture);
              seal.anchor.set(0.5, 0.45);
              seal.scale.set(badgeWidth / texture.orig.width);
              seal.position.set(left + badgeWidth / 2, -5);
              seal.tint = tint;
              banner.addChild(seal);
            }
            popTxt.position.set(left + badgeWidth / 2, -5);
            banner.addChild(popTxt);
            nameTxt.position.set(left + badgeWidth + 3, -5);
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
            if (activeItem && !this.strategic) {
              for (const [texture, width] of [
                [this.chrome[1]!, 70],
                [this.chrome[2]!, 70 * pct],
              ] as const) {
                if (!width) continue;
                const bar = new Sprite(texture);
                bar.position.set(-35, 9);
                bar.width = width;
                bar.height = 5;
                banner.addChild(bar);
              }
            }

            this.cityBanners.set(key, banner);
            this.world.addChild(banner);
          }
          // Let a close zoom reveal the drawing without enlarging the nameplate over it.
          banner.label = city.id;
          banner.visible = city.id !== this.loyaltyCityId;
          const labelScale = this.strategic ? Math.max(1, .84 / this.zoom) : Math.min(1, 1.25 / this.zoom);
          banner.scale.set(labelScale);
          banner.position.set(sx, sy + TILE_H / 2 + (small ? 22 : 25) + 16 * labelScale);
          banner.zIndex = 20000;
        }

        if (!unitsHere.length) continue;
        const owners = [...new Set(unitsHere.map(u => u.ownerCivId))];
        for (const [i, ownerId] of owners.entries()) {
          const stack = owners.length === 1 ? unitsHere : unitsHere.filter(u => u.ownerCivId === ownerId);
          const topUnit = stack.find(u => u.id === markedId) ?? stack[0]!;
          const unitKey = key + '/' + ownerId;
          const foreign = ownerId !== humanCiv.id;
          const allegiance = unitAllegiance(this.state, humanCiv.id, ownerId);
          const active = topUnit.id === markedId;
          const domain = UNITS_BY_ID[topUnit.typeId]!.domain;
          const embarked = isCoastEmbarked(this.state, topUnit);
          const naval = domain === 'naval' || embarked;
          activeUnitKeys.add(unitKey);

          let footing = this.unitFootings.get(unitKey);
          if (!footing) {
            footing = new UnitFooting(this.tactical);
            this.unitFootings.set(unitKey, footing);
            this.actors.addChild(footing);
          }
          const spacing = Math.min(32, 76 / Math.max(1, owners.length - 1));
          const trackHub = tile.hasRailroad && links && !city && !naval
            ? this.roadArt.pointOnArm(gy * width + gx, Math.floor(Math.log2(links)), 1) : undefined;
          const footX = (trackHub?.x ?? sx) + (city ? 31 : 0) + (i - (owners.length - 1) / 2) * spacing,
            footY = trackHub?.y ?? (sy + TILE_H * (city ? 0.74 : 0.62));
          footing.position.set(footX, footY);
          footing.scale.set(city ? 0.82 : 1);
          const stackReady = !foreign && stack.some((u) => awaitsOrders(u));
          footing.setAppearance(active, naval, allegiance.color, stackReady);
          footing.zIndex = row * 10 + 4;

          if (active && !naval) {
            this.selectionRingScale = city ? 0.41 : 0.63;
            this.selectionRing.scale.set(this.selectionRingScale);
            this.selectionRing.position.set(footX, footY);
            this.selectionRing.zIndex = row * 10 + 4.5;
            this.selectionRing.visible = true;
          }

          const dir = this.unitFacing.get(topUnit.id) ?? 'se';
          const attack = this.attacks.get(topUnit.id);
          const tex = this.unitFrame(topUnit, attack ? 'attack' : 'idle', attack?.dir ?? dir);
          let unitShadow = this.unitShadows.get(unitKey);
          if (!unitShadow) {
            unitShadow = new Sprite(tex);
            unitShadow.tint = 0x1e130a;
            unitShadow.alpha = 0.55;
            this.unitShadows.set(unitKey, unitShadow);
            this.actors.addChild(unitShadow);
          }
          let unitSprite = this.unitSprites.get(unitKey);
          if (!unitSprite) {
            unitSprite = new Sprite(tex);
            this.unitSprites.set(unitKey, unitSprite);
            this.actors.addChild(unitSprite);
          }
          const anchorY = naval ? 0.76 : 0.9;
          unitShadow.anchor.set(0.5, anchorY);
          unitSprite.anchor.set(0.5, anchorY);
          const singleHeight = embarked ? 40 : domain !== 'land' ? 82 : heavyUnits.has(unitArtId(topUnit.typeId)) ? 80 : 68;
          const height = (singleHeight + (topUnit.isArmy ? 14 : 0)) * (city ? 0.85 : 1);
          const faceWest = embarked && dir.endsWith('w');
          setUnitFrame(unitShadow, tex, height, faceWest);
          setUnitFrame(unitSprite, tex, height, faceWest);
          if (!this.activeTweens.has(topUnit.id)) {
            unitSprite.position.set(footX, footY);
            unitShadow.position.set(footX + 1.8, footY + 1.5);
          }
          unitShadow.zIndex = row * 10 + 4.8;
          unitSprite.zIndex = row * 10 + 5;

          const labelled = active && selected ? selected : topUnit;
          const unitName = UNITS_BY_ID[labelled.typeId]!.name;
          const garrison = city?.ownerCivId === humanCiv.id && !foreign ? city : undefined;
          const rallied = this.rallyIds.size ? stack.filter(u => this.rallyIds.has(u.id)).length : 0;
          const showName = active || ((rallied || garrison) && stack.length === 1);
          const identity = [rallied && (stack.length === 1 ? 'Rally' : 'Rally · ' + rallied + '/' + stack.length), garrison && 'Garrison', showName && unitName, labelled.isArmy && 'Army', embarked && 'Coastal passage',
            stack.length > 1 && `${stack.length} units`].filter(Boolean).join(' · ');
          const health = active || foreign || labelled.hp < labelled.maxHp ? `HP ${labelled.hp}/${labelled.maxHp}` : '';
          const status = labelled.ownerCivId === humanCiv.id ? unitStatus(labelled) : '';
          const statusText = active || status !== 'Ready' ? status : '';
          const badgeText = foreign
            ? [stack.length > 1 ? stack.length + ' units' : unitName + (labelled.isArmy ? ' Army' : ''), health].join(' · ')
            : [identity || unitName, [health, statusText].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
          let uBadge = this.unitBadges.get(unitKey);
          if (!uBadge) {
            uBadge = new Container();
            const plate = new NineSliceSprite({
              texture: this.chrome[5]!, leftWidth: 13, rightWidth: 13, topHeight: 13, bottomHeight: 13,
            });
            plate.scale.set(.25);
            const label = new Text({
              resolution: this.textResolution,
              style: { fontSize: 14, lineHeight: 16, fill: 0xffffff, align: 'center', fontWeight: 'bold', fontFamily: ['Source Sans 3 Variable', 'sans-serif'] },
            });
            label.anchor.set(.5, 1);
            const heading = new Text({ resolution: this.textResolution,
              style: { fontFamily: ['Source Sans 3 Variable', 'sans-serif'], fontSize: 15, fontWeight: 'bold', fill: 0xffffff } });
            heading.anchor.set(.5, 1);
            const swatch = new Graphics().roundRect(0, 0, 7, 10, 1).fill(0xffffff);
            uBadge.addChild(plate, label, heading, swatch);
            this.unitBadges.set(unitKey, uBadge);
            this.unitLabels.addChild(uBadge);
          }
          const [plate, label, heading, swatch] = uBadge.children as [NineSliceSprite, Text, Text, Graphics];
          const concentration = stack.length > 1 || labelled.isArmy;
          uBadge.visible = !this.strategic || active || concentration || !!rallied;
          label.text = this.strategic && !active && !rallied && concentration
            ? (foreign ? allegiance.name + ' · ' : '') + (stack.length > 1 ? stack.length + ' units' : 'Army') : badgeText;
          label.tint = rallied || active || stackReady ? 0xffdf78 : foreign ? 0xfff4da : 0xc8bea6;
          label.y = -4;
          heading.visible = swatch.visible = foreign && (!this.strategic || active);
          let titleWidth = 0, titleHeight = 0;
          if (heading.visible) {
            heading.text = allegiance.name + ' · ' + allegiance.stance;
            heading.tint = allegiance.treaty === 'war' ? 0xffb4a2 : 0xfff4da;
            heading.position.set(5, label.y - label.height);
            titleWidth = heading.width + 12;
            titleHeight = heading.height;
            swatch.tint = allegiance.color;
            swatch.position.set(-titleWidth / 2, heading.y - titleHeight / 2 - 5);
          }
          const plateWidth = Math.max(label.width, titleWidth) + 16, plateHeight = label.height + titleHeight + 8;
          plate.width = plateWidth * 4;
          plate.height = plateHeight * 4;
          plate.position.set(-plateWidth / 2, -plateHeight);
          this.visibleUnits.push({
            unit: topUnit,
            garrison,
            shadow: unitShadow,
            sprite: unitSprite,
            badge: uBadge,
            badgeOffset: 0,
            footing,
            footX,
            footY,
            height,
          });
          uBadge.zIndex = rallied ? 2 : active ? 1 : 0;
        }
      }
    }

    this.ground.flush();
    this.sea.clip.texture.source.update();
    this.roadWaterMask.texture = this.sea.clip.texture;
    this.placeUnitLabels();

    const cleanup = <T extends Container>(map: Map<string, T>, active: Set<string>) => {
      for (const [k, obj] of map) {
        if (!active.has(k)) {
          obj.destroy({ children: true });
          map.delete(k);
        }
      }
    };

    cleanup(this.reliefSprites, activeRelief);
    cleanup(this.tileSprites, activeTileKeys);
    cleanup(this.groundMarks, markedRows);
    cleanup(this.landmarkSprites, activePinKeys);
    cleanup(this.citySprites, activeCityKeys);
    cleanup(this.cityBanners, activeCityKeys);
    for (const key of this.cityBannerSig.keys())
      if (!activeCityKeys.has(key)) this.cityBannerSig.delete(key);
    cleanup(this.unitFootings, activeUnitKeys);
    cleanup(this.unitShadows, activeUnitKeys);
    cleanup(this.unitSprites, activeUnitKeys);
    cleanup(this.unitBadges, activeUnitKeys);
  }

  /** Ease each unit label toward full strength when it or its unit is in focus, and toward the map otherwise. */
  private fadeUnitLabels(now: number) {
    const elapsed = now - this.labelFadeAt;
    this.labelFadeAt = now;
    const step = this.reducedMotion.matches ? 1 : 1 - Math.exp(-Math.max(0, elapsed) / LABEL_FADE.easeMs);
    const point = this.hoverPoint && { x: (this.hoverPoint.x - this.world.x) / this.zoom, y: (this.hoverPoint.y - this.world.y) / this.zoom };
    const under = (obj: Container) => !!point && obj.getLocalBounds().containsPoint((point.x - obj.x) / obj.scale.x, (point.y - obj.y) / obj.scale.y);
    const moving = this.isDragging || now - this.cameraMovedAt < LABEL_FADE.settleMs;
    for (const { unit, badge, sprite } of this.visibleUnits) {
      if (!badge.visible) continue;
      const focused = badge.zIndex > 0 || unit.id === this.selectedUnitId || under(badge) || under(sprite);
      const plate = badge.children[0]!;
      const target = focused ? 1 : moving ? LABEL_FADE.moving : LABEL_FADE.rest;
      const plateTarget = focused ? 1 : LABEL_FADE.restPlate;
      badge.alpha += (target - badge.alpha) * step;
      plate.alpha += (plateTarget - plate.alpha) * step;
    }
  }

  private placeUnitLabels() {
    this.labelZoom = this.zoom;
    const gap = 3 / this.zoom;
    const placed: { left: number; right: number; top: number; bottom: number }[] = [];
    this.visibleUnits.sort((a, b) => b.badge.zIndex - a.badge.zIndex || b.footY - a.footY);
    for (const entry of this.visibleUnits) {
      const { footX, footY, sprite, badge, height } = entry;
      if (!badge.visible) continue;
      badge.scale.set(1 / this.zoom);
      const left = footX - badge.width / 2, right = footX + badge.width / 2;
      const inkTop = sprite.texture.trim?.y ?? sprite.texture.orig.height * .04;
      let bottom = footY - height * sprite.anchor.y + inkTop * sprite.scale.y - gap;
      const labelHeight = badge.height;
      for (;;) {
        const overlap = placed.find(box => left < box.right + gap && right + gap > box.left &&
          bottom > box.top - gap && bottom - labelHeight < box.bottom + gap);
        if (!overlap) break;
        bottom = overlap.top - gap;
      }
      entry.badgeOffset = bottom - footY;
      badge.position.set(sprite.x, sprite.y + entry.badgeOffset);
      placed.push({ left, right, top: bottom - labelHeight, bottom });
    }
  }
}
