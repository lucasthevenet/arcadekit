import * as Effect from "effect/Effect"
import type * as Event from "./Event.js"
import type * as Scene from "./Scene.js"
import { compiledOf } from "./internal/kernel/contract.js"

/** A `Message.authority` addressed at one scene of the session. It enters the next frame as an ordinary input. */
export interface Submission {
  readonly scene: string
  readonly key: string | undefined
  readonly message: { readonly _tag: string }
}

/** What a policy of a session sees. A simulation has no services, so the event is the whole context. */
export interface Occasion<S extends Scene.Shape, F extends Event.Any> {
  readonly tick: number
  /** The key of the scene that emitted it, if it is a collection. */
  readonly key: S["key"]
  readonly event: F["Type"]
}

/** A policy of a session: confirmed events of one scene, on the authority, in tick order. */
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
 * Subscribe to a confirmed event of a session. The handler runs only on the authority and may answer with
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
export function onConfirmed<S extends Scene.Shape, F extends Event.Any>(
  scene: Scene.Contract<S>, event: F & (F["Type"] extends S["event"] ? unknown : never)
) {
  if (!compiledOf(scene)?.options.events?.includes(event)) {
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
