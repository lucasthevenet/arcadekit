import { sameScene } from "../internal/settings.js"
import { Context, Effect, Queue, Schema, Stream, type Scope } from "effect"
import type { Kind, TypeLambda } from "effect/HKT"
import { Component, type Renderer, type View } from "effect/ui"
import * as Scene from "../Scene.js"
import * as Session from "../Session.js"

/** Internal props of a controlled component. Snapshots never enter a game checkpoint. */
export interface Snapshot {
  readonly id: number
  readonly status: Scene.Status
  readonly logic: Scene.Any
  readonly state: unknown
  readonly hosted: boolean
  readonly pending: boolean
  readonly children: ReadonlyMap<string, Snapshot>
}

const Props = Schema.declare<Snapshot>((value): value is Snapshot =>
  typeof value === "object" && value !== null && "children" in value && value.children instanceof Map)
const Forward = Schema.TaggedStruct("@arcadekit/dispatch", { id: Schema.Int, action: Schema.Unknown })
export type Input = typeof Forward.Type
type Message = { readonly _tag: string }

/** A host view carries the exact program it presents and all UI service requirements. */
export interface Screen<K, L extends Scene.Any, R, V extends View.Elements = View.Elements> {
  readonly kind: K
  readonly logic: L
  readonly component: Component.Component<string, Snapshot, null, Message, Input, R, V>
}

type Bindings<L> = L extends { readonly bindings: (s: never) => infer C } ? C : {}
interface NoPlacement extends TypeLambda { readonly type: unknown }
type Child<K, L extends Scene.Any, M, C extends TypeLambda> = Kind<C, never, never, M, L["spec"]> & {
  readonly pending: boolean
  readonly hosted: boolean
  readonly active: boolean
  readonly status: Scene.Status | undefined
  <R>(child: Screen<K, L, R>): View.Child<M, R> | null
}

/** The vocabulary comes from the host. Only child placement and world drawing belong to ArcadeKit. */
export type Helper<K, V extends View.Elements, F extends TypeLambda, L extends Scene.Any, C extends TypeLambda = NoPlacement> =
  View.WithTags<Scene.Intent<L["spec"]>, Scene.Props<L["spec"]>, V> & {
    readonly children: {
      readonly [N in keyof Bindings<L>]-?: Child<K, Extract<Bindings<L>[N], Scene.Mount>["scene"], Scene.Intent<L["spec"]>, C>
    }
    readonly viewport: Kind<F, never, never, never, L["spec"]>
  }

/** Build a platform's scene constructor from its Effect UI component and viewport. */
export function host<F extends TypeLambda, C extends TypeLambda = NoPlacement>() {
  return <const K extends string, V extends View.Elements>(
    kind: K, component: Component.Define<V>,
    viewport: (h: View.WithTags<Message, Snapshot, V>, snapshot: Snapshot) => unknown,
    placeRenderer?: (h: View.WithTags<Message, Snapshot, V>, snapshot: Snapshot) =>
      (renderer: never, options?: never) => unknown
  ) => <L extends Scene.Any>(logic: L) => {
    const actions = logic.spec.actions ?? []
    if (actions.some(a => a.tag === "@arcadekit/dispatch")) throw new TypeError("Reserved action tag")
    const messages = Schema.Union([...(actions as unknown as readonly Schema.Codec<Message>[]), Forward])
    const control = Component.define({
      name: logic.spec.name, model: Schema.Null, props: Props, message: messages, events: Forward
    }).logic({
      init: () => null,
      update: ($, msg) => $.emit(Schema.is(Forward)(msg) ? msg :
        { _tag: "@arcadekit/dispatch", id: $.props.id, action: msg })
    })
    return {
      make<A extends View.Content<Scene.Intent<L["spec"]>, any>>(options: {
        readonly view: (h: Helper<K, V, F, L, C>, model: Scene.Model<L["spec"]>) => A
      }): Screen<K, L, View.Requirements<A>, V> {
        const ui = component(control).make({
          view: h => {
            const snapshot = h.props
            const state = snapshot.state as Scene.State<L["spec"]>
            // Conditional entries can be absent. Reading a placer never creates an instance.
            const children = new Proxy({}, {
              get(_, name) {
                if (typeof name !== "string") return undefined
                const bound = snapshot.children.get(name)
                const place = (child: Screen<K, Scene.Any, unknown> | object, options?: unknown) => {
                  if (!bound || bound.status === "sleeping") return null
                  // The same typed host operation can target the bound instance instead of the parent.
                  if (!("component" in child)) {
                    if (!placeRenderer) throw new TypeError("Wrong child view for " + name)
                    return placeRenderer(h, bound)(child as never, options as never)
                  }
                  if (!("kind" in child) || !("logic" in child) || child.kind !== kind || !sameScene(child.logic, bound.logic)) throw new TypeError("Wrong child view for " + name)
                  return (child as Screen<K, Scene.Any, unknown>).component(h, { key: String(bound.id), props: bound, onEmit: event => event })
                }
                return Object.assign(place, { pending: !!bound?.pending, hosted: !!bound?.hosted, active: !!bound, status: bound?.status })
              }
            })
            const helper = Object.create(h, {
              props: { value: state.props }, children: { value: children },
              viewport: { value: viewport(h, snapshot) }
            }) as Helper<K, V, F, L, C>
            return options.view(helper, state.model) as View.Content<Message, View.Requirements<A>>
          }
        })
        return { kind, logic, component: ui }
      }
    }
  }
}

/** Each attachment reads its own latest published frames, including during remounts. */
export class Frames extends Context.Service<Frames, {
  readonly read: (id: number) => unknown
  readonly send: (id: number, action: unknown) => void
}>()("arcadekit/Presentation/Frames") {}

export type Live<L extends Scene.Any> = L extends Scene.Tree
  ? Pick<Session.Match<Scene.Members<L>, Scene.Failure<L>, Scene.LoadError<L>>, "read" | "changes" | "send" | "player">
  : Pick<Session.Session<L["spec"]>, "read" | "changes" | "send" | "player">
export type Services<L extends Scene.Any> = Scene.Requirements<L>

type Leaf = Pick<Session.Session<Scene.Spec>, "read" | "changes" | "send" | "player">
type Tree = Pick<Session.Match<Scene.Any>, "read" | "changes" | "send" | "player">

// Erase only the heterogeneous simulation states inside the bridge.
function project(logic: Scene.Any, value: unknown) {
  const flat = new Map<number, Snapshot & { children: Map<string, Snapshot> }>()
  const append = (scene: Scene.Any, id: number, state: unknown, hosted = false, pending = false, status: Scene.Status = "active") => {
    const node = { logic: scene, id, state, status, hosted, pending, children: new Map<string, Snapshot>() }
    flat.set(id, node)
    return node
  }
  if (!Scene.isTree(logic)) return { root: append(logic, 0, value), flat }
  const snapshot = value as Session.Snapshot<Scene.Any>
  for (const item of snapshot.scenes) {
    const node = append(item.scene, item.id, item.state, !!item.hosted, item.pending !== undefined, item.status)
    if (item.parentId !== undefined && item.childName !== undefined) {
      const children = flat.get(item.parentId)!.children
      children.set(item.childName, node)
    }
  }
  const root = flat.get(snapshot.scenes[0]!.id)!
  if (root.logic !== logic) throw new TypeError("The session belongs to another scene")
  return { root, flat }
}

/** Attach a controlled UI root. Closing this scope releases observers and input only. */
export function attach<L extends Scene.Any, R, E>(
  logic: L, session: Live<NoInfer<L>>,
  mount: (initial: Snapshot, send: (event: Input) => void) =>
    Effect.Effect<Pick<Renderer.Root<unknown, never, Snapshot>, "setProps">, E, R>,
  publication: "observe" | "drive" = "observe"
) {
  return Effect.gen(function*() {
    const live = session as Leaf | Tree
    if ("scene" in live && !sameScene(live.scene as Scene.Any, logic)) throw new TypeError("The session belongs to another scene")
    const input = yield* Queue.dropping<Input>(256)
    let active = true
    yield* Effect.addFinalizer(() => {
      active = false
      return Effect.asVoid(Queue.shutdown(input))
    })
    let current = yield* (live as Leaf).read(s => project(logic, s))
    const send = (event: Input) => {
      if (active && !Queue.offerUnsafe(input, event)) {
        Effect.runFork(Effect.logWarning("Presentation input queue full"))
      }
    }
    const root = yield* mount(current.root, send).pipe(Effect.provideService(Frames, {
      read: id => current.flat.get(id)?.state,
      send: (id, action) => send({ _tag: "@arcadekit/dispatch", id, action })
    }))
    const dispatch = (event: Input) => Effect.gen(function*() {
      const target = current.flat.get(event.id)
      if (target?.status !== "active") return
      const action = yield* target.logic.decodeAction(event.action) as Effect.Effect<Message, Scene.InvalidAction>
      const player = target.logic.spec.actions?.find(a => a.tag === action._tag)?.source === "player"
      const address = { instance: event.id }
      if (Scene.isTree(logic)) {
        const tree = live as Tree
        if (player) yield* tree.player(target.logic, address).send(action as never)
        else yield* tree.send(target.logic, action as never, address)
      } else {
        const leaf = live as Leaf
        if (player) yield* leaf.player.send(action as never)
        else yield* leaf.send(action as never)
      }
    })
    // FIFO for UI events. A retired ID cannot deliver to its replacement.
    yield* Effect.forkScoped(Effect.forever(Effect.catch(Effect.flatMap(Queue.take(input), dispatch), error =>
      error._tag === "Inactive" || error._tag === "Closed" ? Effect.void : Effect.logWarning(error))), { startImmediately: true })
    // A browser driving its own clock publishes synchronously before drawing.
    // An independently running session publishes through its observation stream.
    let previous = current
    const publish = (value: unknown) => {
      previous = current
      current = project(logic, value)
      root.setProps(current.root)
    }
    if (publication === "observe") yield* Effect.forkScoped((live as Leaf).changes(s => s).pipe(
      Stream.runForEach(s => Effect.sync(() => publish(s))),
      Effect.catchTag("Closed", () => Effect.void)
    ), { startImmediately: true })
    return {
      publish,
      status: (id: number) => current.flat.get(id)?.status,
      current: (id: number) => current.flat.get(id)?.state,
      previous: (id: number) => previous.flat.get(id)?.state,
      dispatch: (id: number, action: unknown) => dispatch({ _tag: "@arcadekit/dispatch", id, action })
    }
  })
}

/** Own an automatically ticking root and its shorter-lived presentation in one scope. */
export function run<L extends Scene.Any, E, R>(
  logic: L & Scene.Runnable<L>, props: Scene.Props<L["spec"]>, attachView: (session: Live<L>) => Effect.Effect<void, E, R>
): Effect.Effect<void, E | Session.TickFailed | Session.Closed | Scene.Failure<L> | Scene.LoadError<L>, Services<L> | Exclude<R, Scope.Scope>> {
  return Effect.scoped(Effect.gen(function*() {
    const session = yield* Session.start<L>(logic, props)
    yield* attachView(session as unknown as Live<L>)
    return yield* session.awaitExit
  })) as Effect.Effect<void, E | Session.TickFailed | Session.Closed | Scene.Failure<L> | Scene.LoadError<L>, Services<L> | Exclude<R, Scope.Scope>>
}
