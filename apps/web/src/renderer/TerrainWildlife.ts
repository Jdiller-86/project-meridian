import { Container, Sprite, type Texture } from 'pixi.js';
import type { TerrainType } from '@meridian/sim-core';
import type { MapViewport } from '../ui/Minimap.js';

type Species = 'fox' | 'butterfly' | 'minnow';
export const wildlifeByTerrain: Partial<Record<TerrainType, Species>> = {
  forest: 'fox', grassland: 'butterfly', plains: 'butterfly', coast: 'minnow',
};
type Site = { x: number; y: number; species: Species };
const between = (min: number, max: number) => min + Math.random() * (max - min);
const smooth = (t: number) => t * t * (3 - 2 * t);

export class TerrainWildlife extends Container<Sprite> {
  readonly sites = new Map<number, Site>();
  private sighting?: {
    key: number;
    site: Site;
    duration: number;
    age: number;
    direction: number;
    phase: number;
  };
  private previous?: Species;
  private delay = between(3, 7);

  constructor(private readonly textures: Record<string, Texture>) {
    super();
    this.eventMode = 'none';
  }

  tick(dt: number, slow: boolean, view: MapViewport) {
    if (!this.sighting) {
      this.delay -= dt;
      if (this.delay > 0) return;
      const visible = [...this.sites].filter(([, p]) =>
        p.x >= view.left && p.x < view.left + view.width && p.y >= view.top && p.y < view.top + view.height,
      );
      const others = visible.filter(([, p]) => p.species !== this.previous);
      const pool = others.length ? others : visible;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      if (!picked) {
        this.delay = 2;
        return;
      }
      const [key, site] = picked;
      this.previous = site.species;
      this.sighting = {
        key, site, duration: between(5, 7), age: 0,
        direction: Math.random() < .5 ? -1 : 1,
        phase: between(0, 6),
      };
      const texture = this.textures[(site.species === 'fox' ? 'fox_gather' : site.species) + '.png']!;
      const count = site.species === 'fox' ? 1 : site.species === 'butterfly' ? 2 : slow ? 3 : 5;
      for (let i = 0; i < count; i++) {
        const sprite = this.addChild(new Sprite(texture));
        sprite.anchor.set(.5);
      }
    }

    const event = this.sighting;
    const { site, direction } = event;
    event.age += dt;
    const t = event.age / event.duration;
    if (t >= 1 || this.sites.get(event.key)?.species !== site.species) {
      for (const sprite of this.removeChildren()) sprite.destroy();
      this.sighting = undefined;
      this.delay = slow ? between(15, 24) : between(9, 18);
      return;
    }
    const fade = smooth(Math.min(1, t * 6, (1 - t) * 6));
    for (const [i, sprite] of this.children.entries()) {
      const phase = event.phase + i * 2.4;
      sprite.alpha = fade;
      if (site.species === 'fox') {
        // Two short trots separated by a still moment at the front of the trees.
        const walk = .46 * smooth(Math.min(1, t / .40)) + .54 * smooth(Math.max(0, (t - .58) / .42));
        const stride = walk * 8 * Math.PI;
        const resting = t >= .4 && t <= .58;
        sprite.texture = this.textures[!resting && Math.sin(stride) > 0 ? 'fox_stride.png' : 'fox_gather.png']!;
        sprite.scale.set(.24 * direction, .24);
        sprite.position.set(
          site.x + direction * (walk - .5) * 40,
          site.y + 17 + 2 * Math.sin(walk * Math.PI) - .8 * Math.sin(stride) ** 2,
        );
      } else if (site.species === 'butterfly') {
        const turn = event.age * 1.65 + phase;
        const wing = .27 + .73 * Math.abs(Math.sin(event.age * 10 + phase));
        sprite.scale.set(.12 * wing, .12);
        sprite.rotation = .5 * Math.cos(turn);
        sprite.position.set(
          site.x + 13 * Math.sin(turn) + direction * (t - .5) * 15,
          site.y - 4 + 5 * Math.cos(turn) + 1.8 * Math.sin(turn * 2),
        );
      } else {
        const wave = event.age * 2.5 + phase;
        sprite.scale.set(direction * (.12 + i * .004), .13);
        sprite.rotation = direction * (.1 + .15 * Math.cos(wave));
        sprite.alpha *= .74 + .16 * Math.sin(wave);
        sprite.position.set(
          site.x + direction * ((smooth(t) - .5) * 44 - (i % 3) * 8 + 7),
          site.y + (i - 2) * 3.5 + 2.2 * Math.sin(wave),
        );
      }
    }
  }
}
