/**
 * Clips of sprites and models, and the node that plays them.
 *
 * `Animation.sprites` and `Animation.model` say which clips there are. `Animation.add` adds a node that plays them, as
 * `AnimationPlayer` does in Godot. It says when a marker passes and when a clip ends, and offers the pose for a node of the page to draw.
 *
 * Add it to a node of the game when the rules depend on it, such as the moment a sword hits. It is saved, rolled back and
 * replayed there. Add it to a node of the page when it is only seen.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 * import { Animation } from "arcadekit/animation"
 * import { Asset } from "arcadekit/assets"
 * import { Draw2D } from "arcadekit/browser"
 *
 * const Pad = Input.actions("Arena", { Strike: Input.button() })
 * const Knight = Animation.sprites({
 *   sheet: Animation.sheet({ width: 32, height: 32, columns: 4, rows: 2 }),
 *   initial: "Idle",
 *   clips: {
 *     Idle: { frames: [0, 1], ticks: 20 },
 *     Strike: { frames: [4, 5, 6, 7], ticks: 4, markers: { Hit: 8 }, next: "Idle" }
 *   }
 * })
 *
 * class Fighter extends Node.Service<Fighter>()("Fighter", {
 *   make: Effect.gen(function*() {
 *     const hits = yield* Node.state(0)
 *     const body = yield* Animation.add("Body", Knight)
 *     yield* Node.connect(Input.pressed(Pad.Strike), () => body.play("Strike"))
 *     yield* Node.connect(body.markers.Hit, () => hits.update(n => n + 1))
 *     return { pose: body.pose, hits: hits.get }
 *   })
 * }) {}
 *
 * export class FighterView extends Node.Service<FighterView>()("FighterView", {
 *   make: Effect.fn(function*({ pose }: Node.Observed<typeof Fighter>) {
 *     const image = yield* Node.load(Asset.texture("/knight.png"))
 *     yield* Draw2D.AnimatedSprite.add("Body", { image, pose, x: -16, y: -32, width: 32, height: 32 })
 *   })
 * }) {}
 * ```
 */
import * as Effect from "effect/Effect"
import { jsonOf } from "../internal/json.js"
import { cellOf, type Heard, signalOf } from "../internal/node/cell.js"
import { adopt, Channel, type Current, Making } from "../internal/node/tree.js"
import type { Deferred } from "../Node.js"
import type { Definition, Layer, PlayOptions, Pose, State } from "./clips.js"

export * from "./clips.js"

/** What a node offers that plays clips. */
export interface Player<K extends string, M extends string, L extends Layer<K>> {
  /** The clip that plays. One that is fading out does not count. */
  readonly clip: Effect.Effect<K>
  /** What to draw. */
  readonly pose: Effect.Effect<Pose<L>>
  /**
   * Play another clip. Nothing happens when it plays already, so a node can say on every tick which one it should be. Use
   * `restart` to begin again.
   */
  readonly play: (clip: K, options?: PlayOptions) => Effect.Effect<void>
  /** A signal for each marker, by its name. A clip that is fading out passes none. */
  readonly markers: { readonly [P in M]: Heard<void> }
  /** A clip came to its end. One that starts over never does. What plays next is playing by then. */
  readonly ended: Heard<K>
}

export interface Options<K extends string, R> {
  /**
   * How fast a clip plays, asked for on each tick that it plays: 1 is as it was made, and at 0 it stands still. Let the steps
   * of a walk follow the distance with this. A clip cannot play backwards.
   */
  readonly speed?: (clip: K) => number | Effect.Effect<number, never, R>
}

/**
 * Add a child that plays these clips. It goes on after the node that adds it has processed, by one tick or by as much of
 * one as `Node.timeScale` says. When that is more than one, it plays them one after another.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const add = <K extends string, M extends string, L extends Layer<K>, R = never>(
  name: string, clips: Definition<K, M, L>, { speed = () => 1 }: Options<K, R> = {}
): Effect.Effect<Player<K, M, L>, never, Making | Current | Deferred<R>> => {
  const make = () => Effect.map(Making, (node): Player<K, M, L> => {
    const { tree } = node, state = cellOf<State<K>>(node, clips.initial, jsonOf(clips.schema))
    const signal = <A>() => signalOf<A>(new Channel({ node, at: node.signals++ }))
    const markers = new Map(clips.marker.literals.map(mark => [mark, signal<void>()])), ended = signal<K>()
    /** What a page showed at the last tick. A page never goes back, so this need not be a state. */
    let before = clips.initial
    node.processes.push({ run: Effect.gen(function*() {
      before = yield* state.get
      // What takes longer than a tick is several of them, so the clip that comes next plays in the same one.
      for (let left = node.time.step; left > 0 && !node.freed; left--) {
        const now = yield* state.get, speeds = new Map<K, number>()
        for (const { clip } of now) {
          const own = speed(clip)
          speeds.set(clip, Effect.isEffect(own) ? yield* own as Effect.Effect<number> : own)
        }
        const next = clips.step(now, clip => speeds.get(clip)!, Math.min(1, left))
        yield* state.set(next.state)
        for (const mark of next.markers) yield* markers.get(mark)!.emit()
        if (next.ended !== null) yield* ended.emit(next.ended)
      }
    }) })
    return {
      clip: Effect.map(state.get, ([{ clip }]) => clip),
      // While its time stands still, what a page showed a tick ago is what it shows now.
      pose: Effect.map(state.get, now => clips.pose(tree.page && tree.earlier && !node.time.stopped ? before : now, tree.dt)),
      play: (clip, options) => state.update(now => clips.play(now, clip, options)),
      markers: Object.fromEntries(markers) as unknown as { readonly [P in M]: Heard<void> }, ended
    }
  })
  // Nodes are found by this key, so it must not be a name that a game gives to a class of its own.
  return adopt({ key: `Animation.${name}`, make }, name, {}) as never
}
