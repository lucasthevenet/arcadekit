/**
 * Position, rotation and scale for a 2D game. These are the same three
 * components as `Transform3d`, for a game that has no use for a third
 * dimension.
 *
 *   commands.spawn(
 *     Card,
 *     Transform2d.Position.of({ x: 120, y: 80 }),
 *     Transform2d.Rotation.of({ angle: Math.PI / 6 })
 *   )
 *
 * They are ordinary components, columns of 32-bit floats that the game's
 * systems write, and that are saved, hashed and replayed. Nothing here draws. A
 * renderer reads them. `@arcadekit/three` draws the entity in the x-y plane,
 * rotated about the axis perpendicular to it.
 *
 * Use one module or the other for an entity, not both. They are distinct
 * components with distinct names, and nothing keeps them in sync. A system
 * that queries `Transform3d.Position` doesn't find an entity that only has
 * `Transform2d.Position`. A save names each by module and component, as the
 * world does, such as `"arcadekit/Transform2d.Position"`.
 *
 * A frame system draws an entity between its last two ticks with
 * `Transform2d.smooth`, from what the app keeps outside the world. An entity
 * that the game teleports has `Transform2d.Teleports`, whose count the tick
 * adds one to, and every reader draws it where it landed.
 */
import type { Effect } from "effect";

import { Component, Field } from "./Ecs/component.ts";
import type {
  ComponentDef,
  Entity,
  FieldDef,
  LiteralName,
} from "./Ecs/component.ts";
import type { EntityColumn } from "./Ecs/query.ts";
import type { Frame, Time, World } from "./Services.ts";
import { Row, smoothingPlaces } from "./TransformSmooth.ts";

/** The module's own transform, of 32-bit floats, whose parts it exports. */
const own = made("arcadekit/Transform2d", Field.f32);

/**
 * An entity's position, in the game's units. Added without a value, it is at
 * the origin.
 *
 * @category Components
 */
export const Position = own.Position;

/**
 * An entity's rotation, in radians. A positive angle turns from the x axis
 * towards the y axis, which is anticlockwise when y points up and clockwise
 * when it points down.
 *
 * @category Components
 */
export const Rotation = own.Rotation;

/**
 * An entity's size along each axis, where 1 is its original size. Added
 * without a value, it is 1 along each.
 *
 * @category Components
 */
export const Scale = own.Scale;

/**
 * How many times an entity has teleported, which the tick that teleports it
 * adds one to. Between two ticks, an entity is drawn on its way from where it
 * was to where it is. One whose `count` changed since the previous frame is
 * drawn where it is instead, at its `Position`, `Rotation` and `Scale`, by
 * every reader of `Transform2d.smooth` and by `@arcadekit/three`.
 *
 *   commands.spawn(Ship, Transform2d.Position, Transform2d.Teleports)
 *
 *   ;(yield* Query.View(Ships)).each((position, teleports) => {
 *     if (position.x > 400) {
 *       position.x -= 800
 *       teleports.count += 1
 *     }
 *   })
 *
 * **When to use**
 *
 * Use with an entity that the game moves, in one tick, from one place to
 * another it doesn't travel through: one that wraps from one edge of the
 * world to the other, or comes back to a checkpoint. Every reader then draws
 * the teleport alike, where a `snap` is a distance each reader gives of its
 * own.
 *
 * **Details**
 *
 * - It is a component of the game, saved, hashed and replayed. A rewind takes
 *   back a teleport with the tick that made it, and a tick run again counts
 *   its own again, so a peer that hears of a teleport late draws the entity
 *   where it landed.
 * - What counts is that the count changed since the previous frame, not what
 *   it is. Added bare, it is 0: no teleport.
 *
 * @category Components
 */
export const Teleports = own.Teleports;

/**
 * A frame's reads of where an entity is drawn between its last two ticks, as
 * `Transform2d.smooth` hands them. Each is `Frame.alpha` of the way from the
 * entity's value a tick ago to the value it is given, the entity's value now.
 *
 * An entity not read in the previous frame, by any frame system or by
 * `@arcadekit/three`, is drawn where it is. That includes a new entity, one in
 * a slot that belonged to another, and every entity in an app's first frame.
 * So is an entity whose `Teleports` count changed since the previous frame, at
 * its position, rotation and scale. Each call of `position`, `rotation` and
 * `scale` returns a new object.
 * `positions`, `rotations` and `scales` blend a run of rows that `eachChunk`
 * hands out, for a loop over columns, and allocate nothing per entity.
 *
 * @category Models
 */
export interface Smooth {
  /**
   * Returns where an entity is drawn, given its `Position`. One that moved
   * farther than `snap` in a tick is drawn at `position` too, for a move the
   * game doesn't count in `Teleports`. Without `snap`, any distance is motion.
   */
  readonly position: (
    entity: Entity,
    position: { readonly x: number; readonly y: number },
    snap?: number
  ) => { x: number; y: number };
  /** Returns the angle an entity is drawn at, given its `Rotation`, turned the shorter way round. */
  readonly rotation: (
    entity: Entity,
    rotation: { readonly angle: number }
  ) => number;
  /** Returns the size an entity is drawn at, given its `Scale`. */
  readonly scale: (
    entity: Entity,
    scale: { readonly x: number; readonly y: number }
  ) => { x: number; y: number };
  /**
   * Blends the positions of a run of rows, as `eachChunk` hands them, into
   * columns of the app's own, which it returns: row `i` of the result is where
   * the entity of row `i` is drawn. The next call overwrites them.
   */
  readonly positions: (
    start: number,
    end: number,
    position: { readonly x: Column; readonly y: Column },
    entities: EntityColumn,
    snap?: number
  ) => { readonly x: Float32Array; readonly y: Float32Array };
  /** Blends the rotations of a run of rows, as `positions` does. */
  readonly rotations: (
    start: number,
    end: number,
    rotation: { readonly angle: Column },
    entities: EntityColumn
  ) => { readonly angle: Float32Array };
  /** Blends the scales of a run of rows, as `positions` does. */
  readonly scales: (
    start: number,
    end: number,
    scale: { readonly x: Column; readonly y: Column },
    entities: EntityColumn
  ) => { readonly x: Float32Array; readonly y: Float32Array };
}

/** A numeric column, as `eachChunk` hands it. */
type Column = { readonly [row: number]: number };

/**
 * Where a frame system draws its entities between their last two ticks, from
 * what the app keeps of their positions, rotations and scales outside the
 * world.
 *
 *   const Draw = System.frame("game/Draw", function* () {
 *     const smooth = yield* Transform2d.smooth
 *     ;(yield* Query.View(Sprites)).each((position, _sprite, entity) => {
 *       const at = smooth.position(entity, position)
 *       context.fillRect(at.x, at.y, 8, 8)
 *     })
 *   })
 *
 * **When to use**
 *
 * Use to draw a game of your own, on a canvas or in a camera that follows an
 * entity, as smoothly as `@arcadekit/three` draws a kind with `smooth: true`.
 * Both read the same store, so a camera that follows an entity drawn by
 * `Three.instances` stays on it between ticks.
 *
 * **Details**
 *
 * - It requires `Frame`, so only a frame system can yield it.
 * - The app records an entity's value when a frame first reads it, and nothing
 *   before: a game that reads nothing smoothly keeps nothing. What it keeps is
 *   not in the world, so the game's hash, log and save are the same with it or
 *   without.
 * - At an `alpha` of 0, just after a tick, an entity is drawn where it was
 *   before that tick. `app.frame()` draws at an `alpha` of 1, where the last
 *   tick left it, and so does a game that ticks only when needed, while it
 *   rests.
 * - When several ticks ran since the last frame, an entity moves from where it
 *   was in that frame. When none ran, it stays between the same two values.
 * - Before the first reader of a frame blends, the app looks at every entity
 *   with `Teleports`, so every reader draws one that teleported where it
 *   landed. A `snap` is the reader's own, and two readers that give different
 *   distances draw a long move differently.
 *
 * @category Services
 */
export const smooth = own.smooth;

/**
 * A transform of a flat game: the components that place an entity in two
 * dimensions, and the reads of where a frame draws it between two ticks. The
 * module is one, named `"arcadekit/Transform2d"`, of 32-bit floats.
 * `Transform2d.define` makes one of the game's own, of the precision it
 * picks.
 *
 * @typeParam N its name, which begins each of its components' names
 * @typeParam C the column of each number of its position, rotation and scale
 *
 * @category Models
 */
export interface Transform<
  N extends string = string,
  C extends Float32Array | Float64Array = Float32Array | Float64Array,
> {
  /** An entity's position, as `Transform2d.Position` is. */
  readonly Position: ComponentDef<
    { x: FieldDef<number, C>; y: FieldDef<number, C> },
    "table",
    `${N}.Position`,
    never
  >;
  /** An entity's rotation, as `Transform2d.Rotation` is. */
  readonly Rotation: ComponentDef<
    { angle: FieldDef<number, C> },
    "table",
    `${N}.Rotation`,
    never
  >;
  /** An entity's size, as `Transform2d.Scale` is. */
  readonly Scale: ComponentDef<
    { x: FieldDef<number, C>; y: FieldDef<number, C> },
    "table",
    `${N}.Scale`,
    never
  >;
  /** How many times an entity has teleported, as `Transform2d.Teleports` counts it. */
  readonly Teleports: ComponentDef<
    { count: FieldDef<number, Uint32Array> },
    "table",
    `${N}.Teleports`,
    never
  >;
  /** Where a frame system draws its entities between two ticks, as `Transform2d.smooth` does. */
  readonly smooth: Effect.Effect<Smooth, never, Frame | Time | World>;
}

/**
 * Defines a transform of a flat game's own, whose position, rotation and
 * scale are numbers of the precision it picks: 32-bit floats, as
 * `Transform2d`'s are, or 64-bit.
 *
 *   export const Place = Transform2d.define("game/Place", { precision: "f64" })
 *
 *   const Card = Component.tag("game/Card", { requires: [Place.Position] })
 *   commands.spawn(Card, Place.Position.of({ x: 0.1, y: 0.7 }))
 *
 * **When to use**
 *
 * Use when the game's rules need more than the seven digits or so of a
 * 32-bit float. `@arcadekit/three` draws a kind of the transform in the x-y
 * plane, as it draws one of `Transform2d`.
 *
 * **Details**
 *
 * - Its components are named after it, as `Transform2d`'s are after the
 *   module: `"game/Place.Position"`, `"game/Place.Rotation"`,
 *   `"game/Place.Scale"` and `"game/Place.Teleports"`. A save names them so.
 * - They hold to what `Transform2d`'s hold to, at the precision picked:
 *   they are saved, hashed, replayed and rewound as their columns hold them.
 * - Its `smooth` reads them between two ticks as `Transform2d.smooth` reads
 *   the module's, and blends them as 32-bit floats, the precision a frame is
 *   drawn at.
 * - It is a transform apart from `Transform2d`. A system that queries
 *   `Transform2d.Position` doesn't find an entity that only has the
 *   transform's `Position`.
 * - Call it once for a name, at the top level of a module, as a component is
 *   defined.
 *
 * @category Constructors
 */
export const define = <const N extends string, P extends "f32" | "f64">(
  name: LiteralName<N>,
  options: { readonly precision: P }
): Transform<N, P extends "f64" ? Float64Array : Float32Array> =>
  made<N, Float32Array | Float64Array>(
    name,
    options.precision === "f64" ? Field.f64 : Field.f32
  ) as Transform<N, P extends "f64" ? Float64Array : Float32Array>;

/** The components of a transform named `name`, each number a field of this type, and its reads between ticks. */
function made<N extends string, C extends Float32Array | Float64Array>(
  name: N,
  field: FieldDef<number, C>
): Transform<N, C> {
  const Position = Component.define(
    `${name}.Position` as LiteralName<`${N}.Position`>,
    { x: field, y: field }
  );
  const Rotation = Component.define(
    `${name}.Rotation` as LiteralName<`${N}.Rotation`>,
    { angle: field }
  );
  const Scale = Component.define(
    `${name}.Scale` as LiteralName<`${N}.Scale`>,
    { x: field, y: field },
    { initial: { x: 1, y: 1 } }
  );
  const Teleports = Component.define(
    `${name}.Teleports` as LiteralName<`${N}.Teleports`>,
    { count: Field.u32 }
  );
  return {
    Position,
    Rotation,
    Scale,
    Teleports,
    smooth: smoothingPlaces(
      (store): Smooth => ({
        positions: (start, end, position, entities, snap) =>
          store.lerp2
            .of(Position)
            .blend(start, end, position.x, position.y, entities, snap),
        rotations: (start, end, rotation, entities) =>
          store.arc.of(Rotation).blend(start, end, rotation.angle, entities),
        scales: (start, end, scale, entities) =>
          store.lerp2.of(Scale).blend(start, end, scale.x, scale.y, entities),
        position: (entity, position, snap) => {
          row.a[0] = position.x;
          row.b[0] = position.y;
          const out = store.lerp2
            .of(Position)
            .blend(0, 1, row.a, row.b, row.of(entity), snap);
          return { x: out.x[0]!, y: out.y[0]! };
        },
        rotation: (entity, rotation) => {
          row.a[0] = rotation.angle;
          return store.arc.of(Rotation).blend(0, 1, row.a, row.of(entity))
            .angle[0]!;
        },
        scale: (entity, scale) => {
          row.a[0] = scale.x;
          row.b[0] = scale.y;
          const out = store.lerp2
            .of(Scale)
            .blend(0, 1, row.a, row.b, row.of(entity));
          return { x: out.x[0]!, y: out.y[0]! };
        },
      }),
      Teleports,
      [Position, Rotation, Scale]
    ),
  };
}

/** One entity's numbers, for a read of one entity by any transform. */
const row = new Row();
