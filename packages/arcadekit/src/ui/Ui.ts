import { sameScene } from "../internal/settings.js"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Queue from "effect/Queue"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type { Component, View } from "effect/ui"
import { BrowserHost, type Html } from "effect/ui/html"
import * as Session from "../Session.js"
import * as Scene from "../Scene.js"

interface Selection<D extends Scene.Spec, Props> {
  readonly props: (model: Scene.Model<D>, state: Scene.State<D>) => Props
  readonly equals?: (previous: Props, next: Props) => boolean
}

export interface Overlay<D extends Scene.Spec, Props, Target, R> extends Selection<D, Props> {
  readonly scene: Scene.Scene<D>
  readonly mount: (
    target: Target, props: Props, send: (message: Scene.Intent<D>) => void, instance: number
  ) => Effect.Effect<(next: Props) => void, never, R>
}

/** Adapt another UI toolkit. Its mount owns the active instance's child scope. */
export function custom<D extends Scene.Spec, Props, Target, R>(
  scene: Scene.Scene<D>, options: Omit<Overlay<NoInfer<D>, Props, Target, R>, "scene">
): Overlay<D, Props, Target, R> {
  return { ...options, scene }
}

type Message = { readonly _tag: string }
type Messages<D extends Scene.Spec, Events extends Message> = {
  readonly [E in Events as E["_tag"]]: (event: E) => Scene.Intent<D> | undefined
}

/** Send selected props to an ordinary Effect UI root. Route its tagged emissions to gameplay. */
export function overlay<
  D extends Scene.Spec, Name extends string, Props, Model, Msg, Events extends Message, R, V extends View.Elements, L
>(
  scene: Scene.Scene<D>,
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, L> & BrowserHost.HtmlRoot<V>,
  options: Selection<NoInfer<D>, NoInfer<Props>> & {
    readonly key?: string
  } & ([Events] extends [never] ? { readonly messages?: never } : { readonly messages: Messages<NoInfer<D>, NoInfer<Events>> })
): Overlay<D, Props, Element, Exclude<R, Html.Host> | Scope.Scope> {
  return {
    scene, props: options.props, ...(options.equals && { equals: options.equals }),
    mount(target, props, send, instance) {
      const messages = options.messages as Record<string, (event: Events) => Scene.Intent<D> | undefined> | undefined
      return Effect.map(BrowserHost.mountEffect(component, Effect.succeed(props), target, {
        key: options.key ?? `${scene.spec.name}-${instance}`,
        head: false,
        onEmit(event) {
          if (!messages || !Object.hasOwn(messages, event._tag)) return
          const intent = messages[event._tag]!(event)
          if (intent !== undefined) send(intent)
        }
      }), root => root.setProps)
    }
  }
}

export interface Handle {
  readonly stop: Effect.Effect<void>
  readonly awaitExit: Effect.Effect<void, Session.Closed | Session.InputFull>
}

type Single<D extends Scene.Spec> = Pick<Session.Session<D>, "scene" | "changes" | "send">
type Match<S extends Scene.Any, P> = Pick<Session.Match<S, never, P>, "changes" | "send">
function single<D extends Scene.Spec, S extends Scene.Any, P>(handle: Single<D> | Match<S, P>): handle is Single<D> {
  return "scene" in handle && !Scene.hasChildren(handle.scene)
}

interface Current<D extends Scene.Spec> {
  readonly id: number
  readonly state: Scene.State<D>
}

/** A HUD observes an existing host. It never advances the clock. */
export function mount<D extends Scene.Spec, Props, Target, R>(
  handle: Single<D>, hud: Overlay<NoInfer<D>, Props, Target, R>, target: NoInfer<Target>
): Effect.Effect<Handle, never, R | Scope.Scope>
export function mount<S extends Scene.Any, P, D extends Scene.Spec, Props, Target, R>(
  handle: Match<S, P>, hud: Overlay<D, Props, Target, R> & (Scene.Scene<D> extends S ? unknown : never),
  target: NoInfer<Target>
): Effect.Effect<Handle, never, R | Scope.Scope>
export function mount<S extends Scene.Any, P, D extends Scene.Spec, Props, Target, R>(
  handle: Single<D> | Match<S, P>, hud: Overlay<D, Props, Target, R>, target: Target
) {
  const { scene } = hud
  const leaf = single<D, S, P>(handle)
  if (leaf && !sameScene(handle.scene, scene)) throw new TypeError("Overlay belongs to a different scene")
  const snapshots: Stream.Stream<Current<D> | undefined, Session.Closed> = leaf
    ? handle.changes(state => ({ id: 0, state }))
    : handle.changes(s => s.scenes.find(item => sameScene(item.scene, scene) && item.status === "active") as Current<D> | undefined)
  const run = Effect.scoped(Effect.gen(function*() {
    const owner = yield* Effect.scope
    const queue = yield* Queue.dropping<{ id: number; message: Scene.Intent<D> }, Session.InputFull>(64)
    yield* Effect.addFinalizer(() => Queue.shutdown(queue))
    let current: { id: number; scope: Scope.Closeable; props: Props; update: (props: Props) => void } | undefined
    const equals = hud.equals ?? Equal.equals
    const render = Stream.runForEach(snapshots, next => Effect.gen(function*() {
      if (current && current.id !== next?.id) {
        const old = current
        current = undefined
        yield* Scope.close(old.scope, Exit.void)
      }
      if (!next) return
      const props = hud.props(next.state.model, next.state)
      if (current) {
        if (!equals(current.props, props)) {
          current.props = props
          current.update(props)
        }
        return
      }
      const scope = yield* Scope.fork(owner)
      const id = next.id
      const send = (message: Scene.Intent<D>) => {
        if (scope.state._tag === "Closed") return
        if (!Queue.offerUnsafe(queue, { id, message })) Queue.failCauseUnsafe(queue, Cause.fail(new Session.InputFull()))
      }
      const update = yield* hud.mount(target, props, send, id).pipe(Scope.provide(scope))
      current = { id, scope, props, update }
    }))
    const dispatch = Effect.forever(Effect.gen(function*() {
      const { id, message } = yield* Queue.take(queue)
      if (leaf) yield* handle.send(message)
      else {
        // The snapshot can already be stale by the time we take the match lock.
        const send = handle.send as Session.Match<Scene.Scene<D>>["send"]
        yield* send(scene, message, { instance: id }).pipe(Effect.catchTag("Inactive", () => Effect.void))
      }
    }))
    yield* Effect.raceFirst(render, dispatch)
  }))
  return Effect.map(Effect.forkScoped(run, { startImmediately: true }), worker => ({
    stop: Fiber.interrupt(worker),
    awaitExit: Effect.flatMap(Fiber.await(worker), exit =>
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? Effect.void : exit)
  }))
}
