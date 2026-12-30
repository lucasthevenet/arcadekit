/**
 * Nodes that emit particles. Such a node owns its particles: it takes them one step on each tick, and they stay where
 * they are in the picture while the node goes on.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Bound, Content } from "../../browser/Renderer.js"
import type { OnPage, Reading } from "../../Node.js"
import { type Live, Making, pageOf, type Lingers, type Seen, touch } from "../node/tree.js"
import { timeIn } from "../node/time.js"
import type { Point } from "../../particles/pool.js"
import { type Drawer, drawing, reading } from "./drawing.js"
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
  readonly rest: (at?: () => P | undefined, rate?: number, by?: number) => void
  readonly wake: (by?: number) => void
  readonly slept: number
  readonly owes: (what: (at: Point, radius: number) => boolean, radius: number) => boolean
  readonly far: number
  readonly extent: () => { readonly x: number; readonly y: number; readonly z: number; readonly radius: number } | undefined
}

/** Something that emits, as far as a node decides about it. Its `rate` is asked for on each tick. */
export interface Flow {
  readonly rate?: Bound<number>
  readonly lifetime: readonly [min: number, max: number]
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
    const emitter = make(props), look = reading<object>(props), [, longest] = props.lifetime
    // Only the plane has scales, and a direction is an angle there.
    const { direction } = props as { readonly direction?: unknown }, toward = typeof direction === "number" ? direction : 0
    let bursts: { readonly amount: number; readonly at: At | undefined }[] = []
    /** Who waits until it is empty. Nothing but bursts is emitted while somebody does, or after that. */
    const waiting = new Set<() => void>()
    let drained = false
    const over = () => emitter.count === 0 && emitter.slept === 0 && bursts.length === 0
    const flows = () => !drained && waiting.size === 0
    const step = (rate: number) => {
      const { pace } = time
      emitter.wake(pace)
      // Nothing is on its way while time stands still, and bursts wait until it goes on.
      if (pace === 0) return emitter.step(undefined, 0, 0)
      const now = bursts, flow = rate !== 0 && flows()
      bursts = []
      const spot = flow || now.length > 0 ? spotted<P>(space, node, 1) : undefined
      const from = spot && ((at = space.identity) => leaving(space, spot, at, toward))
      emitter.step(flow ? from?.() : undefined, rate, pace)
      if (from) for (const { at, amount } of now) emitter.burst(from(at && whole(at)), amount)
      if (waiting.size > 0 && over()) {
        drained = true
        for (const done of waiting) done()
        waiting.clear()
      }
    }
    const { tree } = node, flowing = rate !== 0
    /** The tick of the last picture that asked for it. */
    let read = -1
    // Who waits until it is empty hears of that, and a burst begins where its node is then.
    const awake = () => tree.drawn === undefined || read >= tree.drawn || waiting.size > 0 || bursts.length > 0
    /** What flows from a node that moves is left along its way. So all that is left to do for it out of sight is to note where. */
    const place = () => {
      const spot = spotted<P>(space, node, 1)
      return spot && leaving(space, spot, space.identity, toward)
    }
    const rest = (rate: number) => emitter.rest(flows() ? place : undefined, rate, time.pace)
    if (Effect.isEffect(rate)) node.process(Effect.map(rate as Effect.Effect<number>, rate => awake() ? step(rate) : rest(rate)))
    else {
      const fixed = rate as number
      node.process(Effect.sync(() => step(fixed)), undefined, () => {
        if (awake()) return false
        rest(fixed)
        return true
      })
    }
    // It rests once nothing of it can be in the picture. Until then it is drawn, also when its node is not.
    const lingers: Lingers = (sees, at, radius) => {
      // Its first picture asks for it wherever it is, so a renderer that has no place for it says so at once.
      if (read < 0) return true
      const { far, slept } = emitter
      if (flowing && !drained && sees(at, radius + far) || emitter.owes(sees, far)) return true
      const all = slept < longest ? emitter.extent() : undefined
      return all !== undefined && sees(all, all.radius + (slept > 0 ? far : 0))
    }
    yield* drawing(service, true, lingers)<N>((renderer, key, seen) => {
      read = tree.tick
      // It comes back into the picture.
      emitter.wake(time.pace)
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
      count: Effect.sync(() => {
        emitter.wake(time.pace)
        return emitter.count
      })
    } satisfies Emitting<At>
  }) as never
