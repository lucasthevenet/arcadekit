/**
 * Nodes that emit particles. Such a node owns its particles: it takes them one step on each tick, and they stay where
 * they are in the picture while the node goes on.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Bound, Content } from "../../browser/Renderer.js"
import type { OnPage, Reading } from "../../Node.js"
import { type Live, Making, pageOf, type Run, touch } from "../node/tree.js"
import { timeIn } from "../node/time.js"
import { type Drawer, drawing, reading } from "./drawing.js"
import type { Seen } from "./paged.js"
import { leaving, spotted } from "./standing.js"

/** What a node that emits particles offers. */
export interface Emitting<in At> {
  /** Emit this many at once, with the next step. `at` is seen from the node. Without it they come from where the node is. */
  readonly burst: (amount: number, at?: At) => Effect.Effect<void>
  /**
   * Emit nothing more than bursts, and wait until the last particle is gone. Give it to `Node.ending`, so that smoke
   * stays for as long as it lasts. When this is interrupted, the node goes on emitting.
   */
  readonly drain: Effect.Effect<void>
  /** How many there are. */
  readonly count: Effect.Effect<number>
}

/** What `Particles.make` and `Particles3D.make` give, as far as a node uses it. */
export interface Emitter<in P> {
  readonly count: number
  readonly burst: (at: P, amount: number) => number
  readonly step: (at?: P, rate?: number, by?: number) => void
}

/** Something that emits, as far as a node decides about it. Its `rate` is asked for on each tick. */
export interface Flow {
  readonly rate?: Bound<number>
}
/** Props of which each has the value of the moment, and where the display is between two ticks. */
export type Now<C> = { readonly [K in keyof C]: Exclude<C[K], Reading<any>> } & Seen

export const particles = <I, S extends Pick<Drawer<any, any>, "stage">>(service: Context.Service<I, S>) => <C extends Flow>() =>
  <P, At extends object, E extends Emitter<P>, N>(
    make: (config: Omit<C, "rate">) => E, whole: (at: At) => P,
    draw: (renderer: S, key: string, emitter: E, look: Now<Omit<C, "rate">>) => Content<N>
  ) => ({ rate = 0, ...props }: C): Effect.Effect<Emitting<At>, never, Making | OnPage | I> => Effect.gen(function*() {
    const renderer = yield* service, node: Live = yield* Making, { space } = renderer.stage, time = timeIn(node)
    pageOf(node)
    const emitter = make(props), look = reading<object>(props)
    // Only the plane has scales, and a direction is an angle there.
    const { direction } = props as { readonly direction?: unknown }, toward = typeof direction === "number" ? direction : 0
    let bursts: { readonly amount: number; readonly at: At | undefined }[] = []
    /** Who waits until it is empty. Nothing but bursts is emitted while somebody does, or after that. */
    const waiting = new Set<() => void>()
    let drained = false
    const over = () => emitter.count === 0 && bursts.length === 0
    const step: Run = Effect.map(Effect.isEffect(rate) ? rate as Effect.Effect<number> : Effect.succeed(rate as number), rate => {
      // Nothing is on its way while time stands still, and bursts wait until it goes on.
      if (time.pace === 0) return emitter.step(undefined, 0, 0)
      const now = bursts, flows = rate !== 0 && !drained && waiting.size === 0
      bursts = []
      const spot = flows || now.length > 0 ? spotted<P>(space, node, 1) : undefined
      const from = spot && ((at = space.identity) => leaving(space, spot, at, toward))
      emitter.step(flows ? from?.() : undefined, rate, time.pace)
      if (from) for (const { at, amount } of now) emitter.burst(from(at && whole(at)), amount)
      if (waiting.size > 0 && over()) {
        drained = true
        for (const done of waiting) done()
        waiting.clear()
      }
    })
    node.processes.push(step)
    yield* drawing(service, true)<N>((renderer, key, seen) => {
      const now = look(), shown = (look: object) => draw(renderer, key, emitter, { ...look, ...seen } as never)
      return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<object>, shown) : shown(now)
    })
    return {
      burst: (amount, at) => Effect.sync(() => {
        touch(node)
        bursts.push({ amount, at })
      }),
      drain: Effect.callback<void>(resume => {
        if (over()) {
          drained = true
          return resume(Effect.void)
        }
        const done = () => resume(Effect.void)
        waiting.add(done)
        return Effect.sync(() => { waiting.delete(done) })
      }),
      count: Effect.sync(() => emitter.count)
    } satisfies Emitting<At>
  }) as never
