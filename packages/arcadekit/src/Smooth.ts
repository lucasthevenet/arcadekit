/**
 * Draws a component of the game's own between its last two ticks, as
 * `Transform2d.smooth` draws a position: a facing, a lean or a charge.
 *
 *   const Facing = Component.define("game/Facing", { angle: Field.f32 })
 *   const SmoothFacing = Smooth.of(Facing, { angle: "arc" })
 *
 * A frame system yields what `Smooth.of` returns, and reads each entity's
 * value `Frame.alpha` of the way from the value it had a tick ago to the value
 * it has now. The app keeps those values outside the world, in the store that
 * `Transform2d.smooth`, `Transform3d.smooth` and `Color.smooth` read, so a
 * game drawn this way has the same hash, log and saved world as one that
 * isn't.
 */
import type { Effect } from "effect";

import type { ComponentDef, Entity, FieldDef } from "./Ecs/component.ts";
import type { EntityColumn } from "./Ecs/query.ts";
import type { Frame, Time } from "./Services.ts";
import { Row, smoothing } from "./TransformSmooth.ts";

/** The fields of a component `Smooth.of` takes: each one a number. */
type Numbers = Record<string, FieldDef<number, unknown>>;

/** A numeric column, as `eachChunk` hands it. */
type Column = { readonly [row: number]: number };

/**
 * How `Smooth.of` blends a field: `"lerp"` linearly, and `"arc"` as an angle
 * in radians, which turns the shorter way round.
 *
 * @category Models
 */
export type Blend = "lerp" | "arc";

/**
 * A frame's reads of a component between its last two ticks, as `Smooth.of`
 * hands them. Each field is `Frame.alpha` of the way from the entity's value a
 * tick ago to the value it is given, the entity's value now. Each call of
 * `value` returns a new object. `values` blends a run of rows that `eachChunk`
 * hands out, for a loop over columns, and allocates nothing per entity.
 *
 * @category Models
 */
export interface Reader<S extends Numbers> {
  /** Returns the value an entity is drawn with, given its value now. */
  readonly value: (
    entity: Entity,
    value: { readonly [K in keyof S]: number }
  ) => { [K in keyof S]: number };
  /**
   * Blends a run of rows, as `eachChunk` hands them, into columns of the app's
   * own, one per field, which it returns: row `i` of a column is the value the
   * entity of row `i` is drawn with. The next call overwrites them.
   */
  readonly values: (
    start: number,
    end: number,
    columns: { readonly [K in keyof S]: Column },
    entities: EntityColumn
  ) => { readonly [K in keyof S]: Float32Array };
}

/**
 * Returns the reads a frame system makes of a component of the game's own
 * between its last two ticks, from what the app keeps outside the world.
 *
 *   const Lean = Component.define("game/Lean", { angle: Field.f32 })
 *   const SmoothLean = Smooth.of(Lean, { angle: "arc" })
 *
 *   const Draw = System.frame("game/Draw", function* () {
 *     const lean = yield* SmoothLean
 *     ;(yield* Query.View(Query.all(Lean))).each((value, entity) => {
 *       sprite.rotation = lean.value(entity, value).angle
 *     })
 *   })
 *
 * **When to use**
 *
 * Use to draw a value of the game's own as smoothly as a position, such as a
 * facing, a lean or a charge. For a transform, use `Transform2d.smooth` or
 * `Transform3d.smooth`, which draw an entity that teleported where it landed.
 *
 * **Details**
 *
 * - Each field is blended linearly, unless `blend` gives it `"arc"`.
 * - It takes a component whose every field is a number. The compiler refuses
 *   one with a `Field.bool`, a `Field.entity`, or a field of any other type.
 * - It holds to the rules of `Transform2d.smooth`. An entity not read in the
 *   previous frame is drawn with the value it has. Every reader of a frame
 *   blends the same two values, whichever call of `Smooth.of` it came from.
 * - The values are kept and blended as 32-bit floats. A whole number is drawn
 *   with the number between, not rounded.
 * - It requires `Frame`, so only a frame system can yield it.
 *
 * @category Services
 */
export const of = <S extends Numbers>(
  component: ComponentDef<S>,
  blend: { readonly [K in keyof S]?: Blend } = {}
): Effect.Effect<Reader<S>, never, Frame | Time> => {
  const names = component.fields as readonly (keyof S & string)[];
  const arcs = names.map((name) => blend[name] === "arc");
  return smoothing((store): Reader<S> => {
    const fields = store.fields.of(component);
    const row = new Row();
    const cells = names.map(() => new Float32Array(1));
    const given: Column[] = [];
    return {
      value: (entity, value) => {
        for (let f = 0; f < names.length; f++) {
          cells[f]![0] = value[names[f]!];
        }
        const out = fields.blend(0, 1, cells, arcs, row.of(entity));
        const drawn = {} as { [K in keyof S]: number };
        for (let f = 0; f < names.length; f++) {
          drawn[names[f]!] = out[f]![0]!;
        }
        return drawn;
      },
      values: (start, end, columns, entities) => {
        for (let f = 0; f < names.length; f++) {
          given[f] = columns[names[f]!];
        }
        const out = fields.blend(start, end, given, arcs, entities);
        const drawn = {} as { [K in keyof S]: Float32Array };
        for (let f = 0; f < names.length; f++) {
          drawn[names[f]!] = out[f]!;
        }
        return drawn;
      },
    };
  });
};
