import type { ComponentDef } from "arcadekit/Ecs";
import type * as Transform2d from "arcadekit/Transform2d";
import type * as Transform3d from "arcadekit/Transform3d";

import type { KindOptions } from "./Three.ts";

/** The transform whose components place the entities of a kind. */
type Transform = Transform3d.Transform | Transform2d.Transform;

/**
 * A kind's options, with the transform that places its entities.
 *
 * @internal
 */
export interface Placing {
  readonly transform: Transform;
}

/**
 * A system's options as its public signature takes them, with a `transform`
 * of `Three.TransformOf`.
 *
 * @internal
 */
export type Placeable<T> = T & {
  readonly transform: { readonly Position: unknown };
};

/**
 * The transform a kind's `transform` is: what the compiler reads of
 * `Three.TransformOf` in a body that is generic in `of`, whose public
 * signature took only a transform.
 *
 * @internal
 */
export const placedBy = (transform: {
  readonly Position: unknown;
}): Transform => transform as Transform;

/**
 * The components that mark an entity as one of the kind, as a list.
 *
 * @internal
 */
export const required = (which: KindOptions): readonly ComponentDef[] =>
  "id" in which.of ? [which.of] : which.of;

/**
 * Whether a kind is placed by a flat game's transform, whose position has
 * two numbers, and is drawn with the loops of the plane.
 *
 * @internal
 */
export const isFlat = (
  transform: Transform
): transform is Transform2d.Transform => transform.Position.fields.length === 2;
