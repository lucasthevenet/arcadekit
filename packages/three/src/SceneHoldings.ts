import { BufferGeometry } from "three";
import type { Material, Mesh, Object3D, Texture } from "three";

import type { SceneShape } from "./Scene.ts";

/**
 * What a system of this module has created, released with the app.
 *
 * @internal
 */
export interface Kept {
  readonly dispose: () => void;
  /**
   * Called just before the scene is drawn, for things built from assets: are
   * the assets still loaded? Anything whose assets aren't is removed from the
   * scene now, so nothing is drawn with assets released since its system ran.
   */
  readonly settle?: () => void;
  /**
   * Called just before the scene is drawn, after `settle`: what the frame's
   * systems drew into a mesh or an object is made ready to draw, and what
   * no system drew into in the frame is let go.
   */
  readonly finish?: () => void;
}

/**
 * A geometry or a material: what this module disposes of for the game.
 *
 * @internal
 */
export type Owned = BufferGeometry | Material;

/**
 * What the systems of this package keep in a scene: the meshes and objects,
 * by the name of the system that keeps them, or by the batch or the pool
 * that holds them, and how many systems draw with each geometry and
 * material.
 *
 * @internal
 */
export interface Held {
  readonly kept: Map<unknown, Kept>;
  readonly owned: Map<Owned, number>;
  /**
   * The size of the canvas, in CSS pixels, when the scene was last rendered:
   * -1 by -1 before it is.
   */
  readonly drawn: { width: number; height: number };
}

const helds = new WeakMap<SceneShape, Held>();

/**
 * What the systems of this package keep in a scene, made the first time one
 * asks.
 *
 * @internal
 */
export const heldIn = (scene: SceneShape): Held => {
  let held = helds.get(scene);
  if (held === undefined) {
    held = {
      kept: new Map(),
      owned: new Map(),
      drawn: { width: -1, height: -1 },
    };
    helds.set(scene, held);
  }
  return held;
};

/**
 * The geometries and materials one system draws with. One that several
 * systems draw with is disposed of when the last of them lets go: when the
 * bundle it was made from is released, or the app closes. Three.js uploads a
 * disposed one again if it is drawn again.
 *
 * @internal
 */
export class Holdings {
  private readonly mine = new Set<Owned>();

  constructor(
    // How many systems hold each one: the scene's.
    private readonly counts: Map<Owned, number>
  ) {}

  hold(resource: Owned | readonly Owned[]): void {
    if (Array.isArray(resource)) {
      for (const one of resource) {
        this.hold(one);
      }
      return;
    }
    const one = resource as Owned;
    if (this.mine.has(one)) {
      return;
    }
    this.mine.add(one);
    this.counts.set(one, (this.counts.get(one) ?? 0) + 1);
    // Disposed of by the game, in a `free`: it is not held any longer.
    one.addEventListener("dispose", this.forget);
  }

  /** Holds what each mesh of an object is drawn with. */
  holdAll(object: Object3D): void {
    object.traverse((part) => {
      if ("geometry" in part && part.geometry instanceof BufferGeometry) {
        this.hold(part.geometry);
      }
      if ("material" in part && part.material !== undefined) {
        this.hold(part.material as Material | Material[]);
      }
    });
  }

  private readonly forget = (event: { readonly target: Owned }): void => {
    const one = event.target;
    one.removeEventListener("dispose", this.forget);
    if (this.mine.delete(one)) {
      this.drop(one);
    }
  };

  /** Fewer systems hold it: returns whether none does. */
  private drop(one: Owned): boolean {
    const left = (this.counts.get(one) ?? 1) - 1;
    if (left > 0) {
      this.counts.set(one, left);
      return false;
    }
    this.counts.delete(one);
    return true;
  }

  letGo(): void {
    for (const one of this.mine) {
      one.removeEventListener("dispose", this.forget);
      if (this.drop(one)) {
        one.dispose();
      }
    }
    this.mine.clear();
  }
}

const isTexture = (value: unknown): value is Texture =>
  typeof value === "object" &&
  value !== null &&
  (value as { isTexture?: boolean }).isTexture === true;

/**
 * Disposes of every geometry and material that the objects and everything
 * under them are drawn with, and every texture those materials hold, in a
 * field or a uniform, each once. Returns the textures.
 *
 * @internal
 */
export const disposeTrees = (
  objects: Iterable<Object3D>
): ReadonlySet<Texture> => {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const object of objects) {
    object.traverse((part) => {
      const { geometry, material } = part as Partial<Mesh>;
      if (geometry !== undefined) {
        geometries.add(geometry);
      }
      for (const one of Array.isArray(material) ? material : [material]) {
        if (one !== undefined) {
          materials.add(one);
        }
      }
    });
  }
  for (const material of materials) {
    const { uniforms } = material as {
      uniforms?: Record<string, { value: unknown }>;
    };
    for (const value of [
      ...Object.values(material),
      ...Object.values(uniforms ?? {}).map((uniform) => uniform.value),
    ]) {
      if (isTexture(value)) {
        textures.add(value);
      }
    }
    material.dispose();
  }
  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
  }
  return textures;
};
