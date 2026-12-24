import * as THREE from 'three';
import { Builder, type BuildStage } from './geo';
import type { Mats } from './materials';
import type { Work } from './work';

const KINDS = ['matte', 'satin', 'wood', 'metal', 'tile', 'leaf', 'glass', 'pane', 'lit'] as const;
type Kind = (typeof KINDS)[number];
export type KitGeometry = Partial<Record<Kind, THREE.BufferGeometry>>;

/** One Builder per material. Everything static in the room ends up in a handful of draw calls. */
export class Kit {
  private b = Object.fromEntries(KINDS.map((k) => [k, new Builder()])) as Record<Kind, Builder>;
  get matte() { return this.b.matte; }
  get satin() { return this.b.satin; }
  get wood() { return this.b.wood; }
  get metal() { return this.b.metal; }
  get tile() { return this.b.tile; }
  get leaf() { return this.b.leaf; }
  get glass() { return this.b.glass; }
  get pane() { return this.b.pane; }
  get lit() { return this.b.lit; }

  /** Sets how the shapes added from here on arrive in the opening. */
  stage(...s: BuildStage) {
    for (const k of KINDS) this.b[k].stage = s;
  }

  *build(): Work<KitGeometry> {
    const out: KitGeometry = {};
    for (const k of KINDS) if (!this.b[k].empty) {
      out[k] = this.b[k].build();
      yield;
    }
    return out;
  }
}

export function kitGroup(geo: KitGeometry, mats: Mats, shadows: { cast?: boolean; receive?: boolean } = {}) {
  const g = new THREE.Group();
  for (const k of KINDS) {
    const geometry = geo[k];
    if (!geometry) continue;
    const m = new THREE.Mesh(geometry, mats[k]);
    const clear = k === 'glass' || k === 'pane' || k === 'lit';
    m.castShadow = !clear && (shadows.cast ?? true);
    m.receiveShadow = !clear && (shadows.receive ?? true);
    if (clear && k !== 'lit') m.renderOrder = 3;
    g.add(m);
  }
  return g;
}
