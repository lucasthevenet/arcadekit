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
import { Resting, sightOf } from "../internal/node/sight.js"
import { exact, timeOf } from "../internal/node/time.js"
import { adopt, Channel, type Current, Making, mark, type Run, write } from "../internal/node/tree.js"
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
   * How fast a clip plays, asked for on each tick: 1 is as it was made, and at 0 it stands still. Let the steps of a walk
   * follow the distance with this. A clip cannot play backwards.
   */
  readonly speed?: (clip: K) => number | Effect.Effect<number, never, R>
}

/**
 * Add a child that plays these clips. It goes on by one tick after the node that adds it has processed.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const add = <K extends string, M extends string, L extends Layer<K>, R = never>(
  name: string, clips: Definition<K, M, L>, { speed = () => 1 }: Options<K, R> = {}
): Effect.Effect<Player<K, M, L>, never, Making | Current | Deferred<R>> => {
  const make = () => Effect.map(Making, (node): Player<K, M, L> => {
    const { tree } = node, time = timeOf(node), state = cellOf<State<K>>(node, clips.initial, jsonOf(clips.schema))
    const signal = <A>() => signalOf<A>(new Channel({ node, at: node.signals++ }))
    const markers = new Map(clips.marker.literals.map(mark => [mark, signal<void>()])), ended = signal<K>()
    /** Whether its speed ever followed something else. It can catch up only at what that is by then, so it rests just where a reach says so. */
    let follows = false
    const near = sightOf(node)
    /** Do something with how fast the clips go now. Most have a speed that nobody has to be asked for. */
    const paced = (now: State<K>, then: (speeds: (clip: K) => number) => Run): Run => {
      const speeds = new Map<K, number>(), asked: Effect.Effect<unknown, never, R>[] = []
      for (const { clip } of now) {
        const own = speed(clip)
        if (Effect.isEffect(own)) asked.push(Effect.map(own as Effect.Effect<number, never, R>, one => speeds.set(clip, one)))
        else speeds.set(clip, own)
      }
      const speedOf = (clip: K) => speeds.get(clip)!
      follows ||= asked.length > 0
      return asked.length === 0 ? then(speedOf) : Effect.flatMap(Effect.all(asked, { discard: true }), () => then(speedOf))
    }
    /**
     * How much of some time goes by before the clip gets to its end, or to a marker. What follows begins in the tick in
     * which that was, also when several ticks are taken at once. Each of them takes `rate`.
     */
    const until = (now: State<K>, speeds: (clip: K) => number, left: number, rate: number, marks: boolean) => {
      const [{ clip }] = now, speed = speeds(clip), far = left > rate && rate > 0 && speed > 0 && (marks || clips.follows(clip)) ? clips.ahead(now, marks) : undefined
      return far === undefined ? left : Math.min(left, exact(Math.max(1, Math.ceil(exact(far / speed / rate))) * rate))
    }
    /** Go on by some time and say what happens in it, one thing after the other. */
    const go = (left: number): Run => Effect.flatMap(state.get, now => paced(now, speeds => {
      const by = until(now, speeds, left, time.rate, true), next = clips.step(now, speeds, by), more = exact(left - by)
      const said = next.markers.length === 0 && next.ended === null ? Effect.void : Effect.gen(function*() {
        for (const mark of next.markers) yield* markers.get(mark)!.emit()
        if (next.ended !== null) yield* ended.emit(next.ended)
      })
      const done = Effect.andThen(state.set(next.state), said)
      return more > 0 ? Effect.andThen(done, Effect.suspend(() => node.freed ? Effect.void : go(more))) : done
    }))
    const step: Run = Effect.suspend(() => go(time.pace))
    /** Go on by some ticks at once, after it has rested. Nobody listened meanwhile. */
    const skip = (ticks: number, rate: number) => {
      const speeds = (clip: K): number => {
        const own = speed(clip)
        return Effect.isEffect(own) ? tree.read(node, () => own as Effect.Effect<number>) : own
      }
      for (let left = ticks; left > 0;) {
        const now = node.cells[state.at] as State<K>, by = until(now, speeds, left, rate, false)
        mark(node, state.at)
        write(node, state.at, clips.step(now, speeds, by).state)
        left = exact(left - by)
      }
    }
    const heard = [...markers.values(), ended].map(it => it["~arcadekit/Node/Signal"] as Channel)
    /** The tick in which somebody last asked for it. When the last picture did not, nobody sees it. */
    let read = tree.tick
    // Who listens hears each marker in its tick, so it goes on for them.
    const resting: Resting | undefined = tree.page && new Resting(node, time, () => tree.drawn === undefined || read >= tree.drawn || follows && near(), () => heard.some(it => it.heard), () => clips.follows((node.cells[state.at] as State<K>)[0].clip), Effect.suspend(() => {
      const { rate } = resting!, by = resting!.go(), { pace } = time
      if (by > pace) skip(exact(by - pace), rate)
      return by === 0 ? Effect.void : step
    }))
    if (!resting) node.process(step, time)
    const settle = () => {
      if (resting && resting.behind > 0) skip(resting.go(), resting.rate)
    }
    const settled = <A>(then: (now: State<K>) => A) => Effect.map(state.get, now => {
      read = tree.tick
      if (!resting || resting.behind === 0) return then(now)
      settle()
      return then(node.cells[state.at] as State<K>)
    })
    return {
      clip: settled(([{ clip }]) => clip),
      pose: settled(now => clips.pose(now, tree.dt)),
      play: (clip, options) => Effect.suspend(() => {
        settle()
        return state.update(now => clips.play(now, clip, options))
      }),
      markers: Object.fromEntries(markers) as unknown as { readonly [P in M]: Heard<void> }, ended
    }
  })
  // Nodes are found by this key, so it must not be a name that a game gives to a class of its own.
  return adopt({ key: `Animation.${name}`, make }, name, {}) as never
}
