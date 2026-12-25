import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Message from "./Message.js"
import type * as Scene from "./Scene.js"
import { jsonOf } from "./internal/json.js"
import { compiledOf } from "./internal/kernel/contract.js"

/** A `Message.authority` addressed at one scene of the session. It enters the next frame as an ordinary input. */
export interface Submission {
  readonly scene: string
  readonly key: string | undefined
  readonly message: { readonly _tag: string }
  /** The message as JSON, encoded with its schema. This is what enters the frame, so every machine reads the same. */
  readonly body: Schema.Json
}

/** What a policy of a session sees. A simulation has no services, so the message is the whole context. */
export interface Occasion<S extends Scene.Shape, M extends Message.Any> {
  readonly tick: number
  /** The key of the scene that emitted it, if it is a collection. */
  readonly key: S["key"]
  readonly message: M["Type"]
}

/** A policy of a session: one message a scene emits in confirmed ticks, on the authority, in tick order. */
export interface Authority<E = never, R = never> {
  readonly scene: string
  readonly tag: string
  readonly run: (occasion: { readonly tick: number; readonly key: string | null; readonly message: unknown }) =>
    Effect.Effect<readonly Submission[], E, R>
}

/**
 * Address a `Message.authority` at a scene of the session. Returning it from a policy submits it, so the result is
 * recorded and replayed and a replay never runs the policy. A message that has no JSON form in its schema throws here.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function submit<S extends Scene.Shape>(
  scene: Scene.Contract<S>,
  message: S["authorizes"],
  ...key: S["key"] extends undefined ? [] : [key: S["key"]]
): Submission {
  const { _tag: tag } = message as { readonly _tag: string }
  const declared = compiledOf(scene)?.accepts[tag]
  if (declared?.source !== "authority") {
    throw new TypeError(`${scene.name} does not list ${tag} in accepts as a Message.authority`)
  }
  return Object.freeze({
    scene: scene.name,
    key: key[0] === undefined ? undefined : String(key[0]),
    message: message as { readonly _tag: string },
    body: jsonOf(declared, "ignore").encode(message)
  })
}

/**
 * Act on a message a scene emitted, once the tick it was emitted in is confirmed. The handler runs only on the
 * authority and may answer with `Policy.submit`, which puts a `Message.authority` in the next frame.
 *
 * @example
 * ```ts
 * import { Message, Policy, Scene } from "arcadekit"
 * import { Effect, Schema } from "effect"
 *
 * class Won extends Message.make("Won", { lap: Schema.Int }) {}
 * const Race = Scene.simulation({ name: "Race", model: Schema.Struct({ lap: Schema.Int }), emits: [Won] })
 *
 * export const announce = Policy.onConfirmed(Race, Won).make(({ message }) =>
 *   Effect.as(Effect.log("lap", message.lap), [])
 * )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function onConfirmed<S extends Scene.Shape, M extends Message.Any>(
  scene: Scene.Contract<S>, message: M & (M["Type"] extends S["emits"] ? unknown : never)
) {
  if (!compiledOf(scene)?.options.emits?.includes(message)) {
    throw new TypeError(`${scene.name} does not list ${message.tag} in emits`)
  }
  return {
    make<E, R>(
      handle: (occasion: Occasion<S, M>) => Effect.Effect<readonly Submission[], E, R>
    ): Authority<E, R> {
      return Object.freeze({
        scene: scene.name,
        tag: message.tag,
        run: ({ tick, key, message: body }: { readonly tick: number; readonly key: string | null; readonly message: unknown }) =>
          Effect.suspend(() => handle({ tick, key: key ?? undefined, message: body } as Occasion<S, M>))
      })
    }
  }
}
