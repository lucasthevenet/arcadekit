/**
 * Let who strikes and who is struck stand still for a moment when a hit lands, each with everything below it. What the hit
 * does to its target, such as a knockback, waits until the target goes on. Hits that follow each other stop for less.
 *
 * It stands on `Node.timeScale`. For a slow motion or a pause, use that.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 * import { HitStop } from "arcadekit/combat"
 * import { Body, Body2D, Shape } from "arcadekit/physics/2d"
 *
 * export const Pad = Input.actions("Pad", { Punch: Input.button() })
 *
 * export class Fighter extends Node.Service<Fighter>()("Fighter", {
 *   make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
 *     const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x, y: 0 })
 *     const stop = yield* HitStop.make({
 *       release: (knock: { readonly x: number; readonly y: number }) => body.push(knock)
 *     })
 *     return { at: body.pose.get, stop }
 *   })
 * }) {}
 *
 * export class Ring extends Node.Service<Ring>()("Ring", {
 *   make: Effect.gen(function*() {
 *     const red = yield* Fighter.add("Red", { x: 0 }), blue = yield* Fighter.add("Blue", { x: 1 })
 *     yield* Node.connect(Input.pressed(Pad.Punch), () =>
 *       blue.stop.hit({ for: "130 millis", by: red.stop, knock: { x: 6, y: 2 } }))
 *   })
 * }) {}
 * ```
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ticksIn } from "../internal/node/time.js"
import { type Current, Making } from "../internal/node/tree.js"
import * as Node from "../Node.js"

export interface Options<Knock, R = never> {
  /**
   * What a hit does to this node once it goes on. It runs once for each hit, in the order in which they landed, in the
   * last tick that stands still. So the first tick that moves has all of it. A hit that stops nothing releases at once.
   */
  readonly release?: (knock: Knock) => Effect.Effect<unknown, never, R>
  /** The schema of a knock. It needs one when it holds something that JSON does not. */
  readonly schema?: Schema.ConstraintCodec<Knock, unknown>
  /**
   * Each further hit keeps this share of the stop that the one before it had, which is 0.7 unless this says otherwise. 1
   * never shortens. A node counts the hits that it takes and those that it lands apart, and a hit lasts for the shorter of
   * what its two sides allow. Hits in one tick are one moment, and count once.
   */
  readonly keeps?: number
  /**
   * After this long without taking a hit, or without landing one, the next one is a first one again. It is half a second
   * unless this says otherwise, and counts while the node goes on.
   */
  readonly within?: Duration.Input
}

const Lands: unique symbol = Symbol.for("arcadekit/combat/HitStop/Lands")

/** The hit stop of who strikes, whatever a hit does to that node itself. */
export interface Striker {
  /** Count a hit that this node lands, and say which share of its stop it keeps. */
  readonly [Lands]: () => Effect.Effect<number>
  /** Stand still for at least this long, from the next tick on. This is no hit, so nothing shortens it. */
  readonly hold: (duration: Duration.Input) => Effect.Effect<void>
}

/** A hit that a node takes. */
export type Hit<Knock> = {
  /** How long a first hit stops both, which is a tick or more. Zero stops nobody. */
  readonly for: Duration.Input
  /** Who struck. It stands still for as long as this hit stops the target. A hazard, such as a trap, leaves it out. */
  readonly by?: Striker | undefined
} & ([Knock] extends [void] ? { readonly knock?: never } : {
  /** What `release` is told. */
  readonly knock: Knock
})

/** The hit stop of a node. */
export interface HitStop<in Knock = void> extends Striker {
  /** This node was hit. Both sides stand still from the next tick on. A stop never gets shorter, and two do not add up. */
  readonly hit: (hit: Hit<Knock>) => Effect.Effect<void>
  /** Seconds until the node goes on, in the time around it. Zero when nothing stops it. */
  readonly left: Effect.Effect<number>
  /** How fast time goes for the node in this tick, with every scale above it. A page can go as fast with it. */
  readonly pace: Effect.Effect<number>
}

/**
 * Give this node a hit stop. Say it in `make`, and not inside of a box, because it stops the node and everything below it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make = <Knock = void, R = never>(
  { release, schema, keeps = 0.7, within = "500 millis" }: Options<Knock, R> = {}
): Effect.Effect<HitStop<Knock>, never, Current | Making | Node.Wiring | Node.Deferred<R>> => Effect.gen(function*() {
  if (!(keeps >= 0 && keeps <= 1)) throw new RangeError(`A hit cannot keep ${keeps} of its stop. Expected 0 to 1`)
  const { tree } = yield* Making
  const ticksOf = (duration: Duration.Input) =>
    Duration.toSeconds(Duration.fromInputUnsafe(duration)) > 0 ? ticksIn(tree, duration) : 0

  /** Counts hits that follow each other. Each time, it says which share of its stop the hit keeps. */
  const streak = Effect.gen(function*() {
    /** The share that the last hit kept, and its tick. Nothing, when the next hit is a first one. */
    const last = yield* Node.state<{ readonly share: number; readonly tick: number } | null>(null)
    // On the clock of the node, so it waits while the node stands still.
    const calm = yield* Node.timer(within, last.set(null))
    return () => Effect.gen(function*() {
      const { tick } = tree, before = yield* last.get
      // Multiplied hit by hit, because a power may round otherwise on another machine.
      const share = !before ? 1 : before.tick === tick ? before.share : before.share * keeps
      yield* last.set({ share, tick })
      yield* calm.start()
      return share
    })
  })
  // Two of them, so that a fighter who took a combo still has a full stop for the first hit that it lands.
  const takes = yield* streak, lands = yield* streak

  const knocks = yield* Node.state<readonly Knock[]>([], schema ? { schema: Schema.Array(schema) } : {})
  // A signal, so that the release runs as the node that was hit, and not as whoever hit it.
  const released = yield* Node.signal<Knock>()
  if (release) yield* Node.connect(released, release)
  const letGo = Effect.gen(function*() {
    const all = yield* knocks.get
    if (all.length === 0) return
    yield* knocks.set([])
    yield* Effect.forEach(all, knock => released.emit(knock), { discard: true })
  })

  const stop = yield* Node.unscaled(Node.timer(0, letGo))
  const pace = yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))
  const hold = (ticks: number) => Effect.gen(function*() {
    // Also when as much is left. A press is heard before the timers have counted this tick, and a process runs after it.
    if (ticks > 0 && ticks * tree.dt >= (yield* stop.left)) yield* stop.start(Duration.seconds(ticks * tree.dt))
  })
  return {
    [Lands]: lands,
    hold: duration => Effect.suspend(() => hold(ticksOf(duration))),
    hit: ({ for: duration, by, knock }) => Effect.gen(function*() {
      const share = Math.min(yield* takes(), by ? yield* by[Lands]() : 1)
      const ticks = Math.round(ticksOf(duration) * share)
      if (release) yield* knocks.update(all => [...all, knock as Knock])
      yield* hold(ticks)
      if (by) yield* by.hold(Duration.seconds(ticks * tree.dt))
      if ((yield* stop.left) === 0) yield* letGo
    }),
    left: stop.left, pace
  } satisfies HitStop<Knock>
})
