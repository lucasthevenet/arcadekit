/**
 * How the hash covers one waiting event's payload: folded from the payload
 * itself, field by field, and not from the JSON its schema writes.
 *
 * `World.hash` covers the events the simulation has yet to read, and an app
 * with a hash check every tick takes it while a tick's events wait, so a
 * horde that emits several hundred a tick paid a schema encode for each of
 * them at every tick. A fold of the payload costs no schema walk and no JSON.
 *
 * A payload's fields are folded with its keys sorted, so that one a game
 * emitted and the same one loaded from a save fold alike: a schema writes a
 * struct's fields in its own order, whatever order the game wrote them in. A
 * field that holds `undefined` folds as one that holds `null`, for the same
 * reason, since a schema writes both as `null`, and `-0` folds as `0`, since
 * JSON has one zero. A number that is not finite needs nothing: a schema
 * writes it as its name and reads the number back.
 *
 * A payload that holds what plain data doesn't, such as a Date, a Map or an
 * instance of a class, has no fold of its own: `folded` gives it up, and its
 * caller covers it by its schema's JSON form instead, as every payload was
 * covered before.
 *
 * No Effect dependency.
 */
import { add, addData, addString, finish } from "./Ecs/hash.ts";

/**
 * The keys the payloads of one event had last, at one depth of them, with the
 * order they are folded in and the word that stands for them. The payloads of
 * an event have one set of keys, so the keys are read once and folded once
 * for the payload that has them, in place of once for each of its fields.
 *
 * @internal
 */
export class Shape {
  /** The keys of the payload folded last, in the order it gave them. */
  given: readonly string[] = [];
  /** Those keys sorted: the order every payload of this shape is folded in. */
  order: readonly string[] = [];
  /** Those keys as one word, folded once for the payload that has them. */
  word = 0;
  /** The shape of what the payloads of this shape hold, one level in. */
  private deeper: Shape | undefined;

  /** Learns `keys`, unless they are the ones learned last. */
  of(keys: readonly string[]): void {
    const { given } = this;
    if (keys.length === given.length) {
      let same = true;
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] !== given[i]) {
          same = false;
          break;
        }
      }
      if (same) {
        return;
      }
    }
    this.given = keys;
    this.order = keys.toSorted();
    let word = add(0, keys.length);
    for (const key of this.order) {
      word = addString(word, key);
    }
    this.word = finish(word);
  }

  /** The shape of what a payload of this shape holds, one level in. */
  inside(): Shape {
    return (this.deeper ??= new Shape());
  }
}

/**
 * The one zero JSON has: a schema writes -0 as 0 and reads 0 back, and
 * adding zero is what turns the one into the other. Every other number is
 * itself, NaN and the infinities among them.
 */
const zeroed = (value: number): number => value + 0;

/**
 * Folds one waiting payload into a hash state, or returns undefined when it
 * holds what plain data doesn't, for its caller to cover another way.
 *
 * @internal
 */
export const folded = (
  state: number,
  value: unknown,
  shape: Shape
): number | undefined => {
  if (typeof value === "object" && value !== null) {
    if (Array.isArray(value)) {
      let h = add(state, value.length);
      for (let i = 0; i < value.length; i++) {
        const next = folded(h, value[i], shape);
        if (next === undefined) {
          return undefined;
        }
        h = next;
      }
      return h;
    }
    // A Date, a Map, an instance of a class: what such a value holds is its
    // own, and only its schema says what a save holds of it.
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return undefined;
    }
    const fields = value as Record<string, unknown>;
    shape.of(Object.keys(fields));
    const { order } = shape;
    const inside = shape.inside();
    let h = add(state, shape.word);
    for (let i = 0; i < order.length; i++) {
      const field = fields[order[i]!];
      if (typeof field === "number") {
        h = addData(h, zeroed(field));
      } else if (typeof field === "object" && field !== null) {
        const next = folded(h, field, inside);
        if (next === undefined) {
          return undefined;
        }
        h = next;
      } else if (field === undefined) {
        h = addData(h, null);
      } else if (typeof field === "function" || typeof field === "symbol") {
        return undefined;
      } else {
        // A string, true or false, a bigint, or null.
        h = addData(h, field);
      }
    }
    return h;
  }
  if (typeof value === "number") {
    return addData(state, zeroed(value));
  }
  if (value === undefined) {
    return addData(state, null);
  }
  if (typeof value === "function" || typeof value === "symbol") {
    return undefined;
  }
  return addData(state, value);
};
