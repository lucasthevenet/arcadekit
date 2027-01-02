import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { type Info, Me } from "../Player.js"

/** Whether whoever is shown the match gets this item. `known` says that they have had it until now. */
export type Test<in A> = (item: A, known: boolean) => boolean
/** An Effect that answers for one viewer and one tick which items they get. */
export type Interest<A, R = never> = Effect.Effect<Test<A>, never, R>

/** Whoever is shown the match: a player, or null for a spectator. */
export class Viewer extends Context.Service<Viewer, { readonly player: Info | null }>()("arcadekit/Replica/Viewer") {}

/** Lets nothing through. */
export const none: Test<unknown> = () => false
/** Ask a test about one part of an item, such as where it is: `Interest.by(beast => beast.at, Interest.radius(me, 50))`. */
export const by = <A, B>(part: (item: A) => B, test: Test<B>): Test<A> => (item, known) => test(part(item), known)
/** What a player gets, who is `Player.Me` in here. A spectator gets nothing of it. */
export const player = <A, R>(interest: Interest<A, R>): Interest<A, Exclude<R, Me> | Viewer> =>
  Effect.flatMap(Viewer, ({ player }) => player === null ? Effect.succeed(none) : Effect.provideService(interest, Me, player))
/** What a spectator gets. A player gets nothing of it. */
export const spectator = <A>(test: Test<A>): Interest<A, Viewer> => Effect.map(Viewer, ({ player }) => player === null ? test : none)
/** What everybody gets, a spectator included. */
export const everybody = <A>(test: Test<A>): Interest<A> => Effect.succeed(test)
/** All there is, for everybody. */
export const all: Interest<unknown> = Effect.succeed(() => true)
/** What any of these lets through. */
export const any = <A, R = never>(...all: readonly Interest<A, R>[]): Interest<A, R> =>
  Effect.map(Effect.all(all), tests => (item, known) => tests.some(test => test(item, known)))

export interface Point {
  readonly x: number
  readonly y: number
  readonly z?: number
}

export interface Radius {
  readonly enter: number
  /** A larger exit radius reduces churn at a view boundary. */
  readonly exit?: number
}

/** Build a per-viewer 2D circle or 3D sphere. Use the same units as the game. */
export function radius(origin: Point, options: number | Radius) {
  const enter = typeof options === "number" ? options : options.enter
  const exit = typeof options === "number" ? options : options.exit ?? enter
  if (![origin.x, origin.y, origin.z ?? 0].every(Number.isFinite)) throw new RangeError("Invalid interest origin")
  if (!Number.isFinite(enter) || !Number.isFinite(exit) || enter < 0 || exit < enter) {
    throw new RangeError("Expected finite 0 <= enter <= exit")
  }
  const { x, y, z } = origin
  return (point: Point, known = false) => {
    if ((point.z === undefined) !== (z === undefined)) return false
    const dx = point.x - x, dy = point.y - y, dz = (point.z ?? 0) - (z ?? 0)
    const limit = known ? exit : enter
    return dx * dx + dy * dy + dz * dz <= limit * limit
  }
}

/** A closed rectangle or box, e.g. an authoritative camera viewport. */
export function box(min: Point, max: Point) {
  const lo = { ...min }, hi = { ...max }
  if (![lo.x, lo.y, hi.x, hi.y, lo.z ?? 0, hi.z ?? 0].every(Number.isFinite) ||
    lo.x > hi.x || lo.y > hi.y || (lo.z === undefined) !== (hi.z === undefined) || (lo.z ?? 0) > (hi.z ?? 0)) {
    throw new RangeError("Invalid interest bounds")
  }
  return (p: Point) => p.x >= lo.x && p.x <= hi.x && p.y >= lo.y && p.y <= hi.y &&
    (lo.z === undefined ? p.z === undefined : p.z !== undefined && p.z >= lo.z && p.z <= hi.z!)
}

/** Match any of the viewer's subscribed regions. */
export function regions<K extends string | number>(ids: Iterable<K>) {
  const set = new Set(ids)
  return (id: K) => set.has(id)
}
