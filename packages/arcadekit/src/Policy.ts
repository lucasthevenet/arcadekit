import * as Effect from "effect/Effect"
import type * as Event from "./Event.js"
import type * as Scene from "./Scene.js"
import { compiledOf } from "./internal/kernel/contract.js"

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
 * handler's errors and service requirements. Attach it with `Scene.withPolicy`.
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
  const events = scene.spec.events ?? []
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

// ---------------------------------------------------------------------------------------------------------------------
// Kernel sessions. A policy still runs on the authority for confirmed events; what it sends back is an input.
// ---------------------------------------------------------------------------------------------------------------------

/** A `Message.authority` addressed at one scene of the session. It enters the next frame as an ordinary input. */
export interface Submission {
  readonly scene: string
  readonly key: string | undefined
  readonly message: { readonly _tag: string }
}

/** What a policy of a kernel session sees. A simulation has no services, so the event is the whole context. */
export interface Occasion<S extends Scene.Shape, F extends Event.Any> {
  readonly tick: number
  /** The key of the scene that emitted it, if it is a collection. */
  readonly key: S["key"]
  readonly event: F["Type"]
}

/** A policy of a kernel session: confirmed events of one scene, on the authority, in tick order. */
export interface Authority<E = never, R = never> {
  readonly scene: string
  readonly tag: string
  readonly run: (occasion: { readonly tick: number; readonly key: string | null; readonly event: unknown }) =>
    Effect.Effect<readonly Submission[], E, R>
}

/**
 * Address a `Message.authority` at a scene of the session. Returning it from a policy submits it, so the result is
 * recorded and replayed and a replay never runs the policy.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function submit<S extends Scene.Shape>(
  scene: Scene.Contract<S>,
  message: S["authorizes"],
  ...key: S["key"] extends undefined ? [] : [key: S["key"]]
): Submission {
  const compiled = compiledOf(scene)
  const tag = (message as { readonly _tag: string })._tag
  if (compiled !== undefined && compiled.messages[tag] === undefined) {
    throw new TypeError(`${scene.name} declares no message ${tag}`)
  }
  return Object.freeze({
    scene: scene.name,
    key: key[0] === undefined ? undefined : String(key[0]),
    message: message as { readonly _tag: string }
  })
}

/**
 * Subscribe to a confirmed event of a kernel session. The handler runs only on the authority and may answer with
 * `Policy.submit`, which puts a `Message.authority` in the next frame.
 *
 * @example
 * ```ts
 * import { Event, Policy, Scene } from "arcadekit"
 * import { Effect, Schema } from "effect"
 *
 * class Won extends Event.make("Won", { lap: Schema.Int }) {}
 * const Race = Scene.simulation({ name: "Race", model: Schema.Struct({ lap: Schema.Int }), events: [Won] })
 *
 * export const announce = Policy.onConfirmed(Race, Won).make(({ event }) =>
 *   Effect.as(Effect.log("lap", event.lap), [])
 * )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function onConfirmed<S extends Scene.Shape, F extends Event.Any>(scene: Scene.Contract<S>, event: F) {
  const declared = compiledOf(scene)?.options.events ?? []
  if (declared.length > 0 && !declared.includes(event)) {
    throw new TypeError(`${scene.name} declares no event ${event.tag}`)
  }
  return {
    make<E, R>(
      handle: (occasion: Occasion<S, F>) => Effect.Effect<readonly Submission[], E, R>
    ): Authority<E, R> {
      return Object.freeze({
        scene: scene.name,
        tag: event.tag,
        run: ({ tick, key, event: body }: { readonly tick: number; readonly key: string | null; readonly event: unknown }) =>
          Effect.suspend(() => handle({ tick, key: key ?? undefined, event: body } as Occasion<S, F>))
      })
    }
  }
}
