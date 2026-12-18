import * as Effect from "effect/Effect"
import type * as Scene from "./Scene.js"

/** A local game owns one match and confirms all of its ticks immediately. */
export interface Options {
  readonly owner: "match"
  readonly delivery: "confirmed"
  readonly role: "authority"
}

/** Stable position in the match's confirmed event stream. Single scenes have instance zero. */
export interface Confirmation {
  readonly instance: number
  readonly tick: number
  readonly index: number
}

export interface Context<D extends Scene.Spec, F extends Scene.Events<D>> {
  readonly confirmation: Confirmation
  readonly event: F["Type"]
  readonly tick: number
  readonly props: Scene.Props<D>
  readonly model: Scene.Model<D>
}

export interface Policy<D extends Scene.Spec, E = never, R = never> {
  readonly scene: Scene.Scene<D>
  readonly tag: string
  readonly run: (state: Scene.State<D>, event: Scene.Fact<D>, confirmation: Confirmation) => Effect.Effect<void, E, R>
}

/**
 * Subscribe to a confirmed fact on the authority. The policy type carries the
 * handler's errors and service requirements. Attach it with `Simulation.withPolicy`.
 *
 * @example
 * ```ts
 * import { Event, Policy, Scene, Tick } from "arcadekit"
 * import { Effect, Schema } from "effect"
 *
 * class Scored extends Event.make("Scored", { points: Schema.Int }) {}
 * const Match = Scene.define({
 *   name: "Match", clock: Tick.fixed(60), model: Schema.Int, events: [Scored]
 * }).logic({
 *   init: () => 0,
 *   step: $ => $.set($.model + 1).emit(new Scored({ points: 1 }))
 * })
 *
 * export const announce = Policy.on(Match, Scored).make(({ event }) =>
 *   Effect.log("Points earned", event.points)
 * )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function on<D extends Scene.Spec, F extends Scene.Events<D>>(
  scene: Scene.Scene<D>,
  fact: F,
  options: Options = { owner: "match", delivery: "confirmed", role: "authority" }
) {
  if (options.owner !== "match" || options.delivery !== "confirmed" || options.role !== "authority") {
    throw new TypeError("Only confirmed, match-owned authority policies are supported")
  }
  const events = [...scene.spec.events ?? [], ...scene.spec.actions?.flatMap(a => a.events) ?? []]
  if (!events.includes(fact)) throw new TypeError(`Unknown policy event ${fact.tag}`)
  return {
    make<E, R>(handle: (ctx: Context<D, F>) => Effect.Effect<void, E, R>): Policy<D, E, R> {
      return {
        scene,
        tag: fact.tag,
        run: ({ tick, props, model }, event, confirmation) => event._tag === fact.tag
          ? Effect.suspend(() => handle({ tick, props, model, event, confirmation }))
          : Effect.void
      }
    }
  }
}

/** Commit a result and its delivery request together at the confirmed authority boundary. */
export function durable<A, E, R>(box: { readonly commit: (value: A) => Effect.Effect<unknown, E, R> }) {
  return {
    on<D extends Scene.Spec, F extends Scene.Events<D>>(
      scene: Scene.Scene<D>, fact: F, select: (ctx: Context<D, F>) => A
    ): Policy<D, E, R> {
      return on(scene, fact).make(ctx => Effect.asVoid(box.commit(select(ctx))))
    }
  }
}
