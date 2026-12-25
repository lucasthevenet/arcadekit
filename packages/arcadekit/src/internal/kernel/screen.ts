/**
 * A logic with a view: the local tier's presentation over the kernel's tree.
 *
 * A view is asked twice. The commit asks it which view draws each slot and which local children it places, through a
 * helper that answers reads and records placements and draws nothing. The host then asks it again for the real
 * elements, with the committed nodes behind `h.children` and `h.place`. Nothing a view does changes a scene: it raises
 * input, which is routed as a device's is, or a message for its own local scene.
 */
import * as Schema from "effect/Schema"
import { Component, type View } from "effect/ui"
import type { Action, Pressable, Values } from "../../input/actions.js"
import { type Compiled, compiledOf, membersOf, recordOf } from "./contract.js"
import type {
  AnyContract, Contract, Logic, LogicIn, Placement as Put, Provides, Reading, SelectedNames, Shape, ShapeOfLogic
} from "./contract.js"
import type { Child, Link, Model, OtherState, Placement, Seat as Station, Seen, Sight } from "./records.js"
import { draw, merge, shared } from "./sights.js"
import type { Id as PlayerId } from "../../Player.js"

/** A station of this machine and the roster member it plays. */
export interface Seat extends Station {
  readonly player: PlayerId
}

/** What a view raises: a button, a choice, or a message its own scene accepts when that scene is local. */
type Raises<S extends Shape> = Pressable | (S["tier"] extends "local" ? S["accepts"] : never)

/** The messages a view of this scene may raise. Only input reaches a simulation from outside. */
export const raisable = ({ tier, accepts }: Compiled) =>
  tier === "local" ? Object.values(accepts) as unknown as readonly Schema.Codec<Tagged>[] : []

type Tagged = { readonly _tag: string }

/** What a view raised, on its way to the node that owns the view. */
export const Sent = Schema.TaggedStruct("@arcadekit/scene", { path: Schema.String, message: Schema.Unknown })
export type Sent = typeof Sent.Type

/**
 * One node as its view sees it. A local scene is drawn as it was committed, and a node of a session as the session
 * predicts it, with what the session has confirmed beside it. Snapshots never enter a checkpoint.
 */
export interface Snapshot extends OtherState {
  readonly path: string
  readonly name: string
  readonly key: string | null
  /** The tick of the commit that created the node. */
  readonly mounted: number
  /** The commit this snapshot is of. */
  readonly tick: number
  readonly model: unknown
  /**
   * The model as the tick before this one showed it, for a view that interpolates. No rollback rewrites it. Absent on
   * the node's first commit.
   */
  readonly previous?: unknown
  /** What the entity of this scene holds. Only a scene that lives in a world has it. */
  readonly parts?: unknown
  /** The same as the tick before this one showed it. */
  readonly previousParts?: unknown
  /** This scene's ECS world, for a view that draws it. Only a scene that declares one has it. */
  readonly world?: unknown
  /** What a screen reader calls the surface, when `h.viewport` named one. */
  readonly label?: string
  readonly props: Model
  readonly seats: readonly Seat[]
  readonly get: (scene: string, key?: string) => unknown
  readonly all: (scene: string) => ReadonlyMap<string | null, unknown>
  /** Children by the entry of `children` they came from, in tree order. */
  readonly children: ReadonlyMap<string, readonly Snapshot[]>
  /** Children this node's view placed, by path. */
  readonly placed: ReadonlyMap<string, Snapshot>
  /** How each session child of this node stands with its room, by the entry of `children` it came from. */
  readonly links: ReadonlyMap<string, Link>
  /** A scene elsewhere captures everything, so this view is inert and what it raises is dropped. */
  readonly inert: boolean
  /** Set on a node of a session's simulation, which a view reaches with input alone. */
  readonly remote?: { readonly at: string; readonly within: string }
  /** What `$.input` holds at this node, for a view that shows its controls. */
  readonly input: Readonly<Record<string, number>>
}

const Props = Schema.declare<Snapshot>((value): value is Snapshot =>
  typeof value === "object" && value !== null && "placed" in value)

/** A logic with its view. `Browser.run`, `Story.run` and any other host accept one of these. */
export interface Screen<out L, out R = never, V extends View.Elements = View.Elements> extends Sight {
  readonly logic: L
  readonly component: Component.Component<string, Snapshot, {}, Tagged, Sent, R, V>
  readonly "~arcadekit/Requirements"?: (_: never) => R
}

export type AnyScreen = Screen<unknown, unknown, never>

/** The logic a host can run: a local scene, which is the only tier a machine owns. */
export type RootLogic<S extends Shape, U, B, R> = Logic<S & { readonly tier: "local" }, U, B, R>

type LocalScreen<S extends Shape, U, B, R, V extends View.Elements> =
  Screen<Logic<S & { readonly tier: "local" }, U, B, unknown>, R, V>

/** What a view may say about a child it draws, beyond which one it is. */
export interface Drawing {
  /**
   * What a screen reader calls this child's surface. A renderer panel draws on a canvas, which has no text of its
   * own, so name it here; without a name it falls back to the scene's own name.
   */
  readonly label?: string
}

/**
 * Draw a child the logic selected. It is absent, not hidden, when logic did not select it. An entry that is an array
 * is a collection, so one member takes its key, and `each` draws all of them in tree order.
 */
type Draw<E, V extends View.Elements> = [Extract<E, readonly unknown[]>] extends [never]
  ? <R>(screen: Screen<LogicIn<E>, R, V>, options?: Drawing) => View.Child<never, R>
  : {
    <R>(
      screen: Screen<LogicIn<E>, R, V>, options: Drawing & { readonly key: ShapeOfLogic<LogicIn<E>>["key"] }
    ): View.Child<never, R>
    readonly each: <R>(screen: Screen<LogicIn<E>, R, V>, options?: Drawing) => readonly View.Child<never, R>[]
  }

export interface AlreadySelected<Name> {
  readonly "Logic already selects this scene. Draw it with h.children": Name
}

/** What a view is given: the host's elements, this scene's state, reads, the seats, and the two ways to add children. */
export type Helper<S extends Shape, U, B, V extends View.Elements, Also = readonly []> =
  & View.WithTags<Raises<S>, S["props"], V>
  & Reading<S, U, Also>
  & {
    readonly key: S["key"]
    /** The commit this view draws. A local scene reads its host's tick; a simulation's view reads its session's. */
    readonly tick: number
    /** The stations of this machine and the roster member each one plays. */
    readonly seats: readonly Seat[]
    /**
     * What the axes and buttons of this scene's `input` read, after routing. It is `actions` and not `input` here,
     * because `h.input` is the HTML element of the same name; a renderer view, which has no elements, reads `h.input`.
     */
    readonly actions: Values<S["input"]>
    /** Children selected by logic, by name. */
    readonly children: { readonly [K in keyof B]-?: Draw<B[K], V> }
    /** How each session child stands with its room. A child that is not a session has no link. */
    readonly links: { readonly [K in keyof B]-?: Link | undefined }
    /**
     * Draw this same scene with a renderer, on a surface of its own inside this view. The node is not duplicated:
     * the canvas and the HTML around it are two views of one scene.
     */
    readonly viewport: <R2>(
      panel: Viewport<Logic<S, U, B, unknown>, R2>,
      options?: { readonly label?: string }
    ) => View.Child<never, R2>
    /** Add a local child here. It lives while the view keeps placing it under the same parent and key. */
    readonly place: <C extends Shape, U2, B2, R2>(
      screen: LocalScreen<C, U2, B2, R2, V> & (C["name"] extends SelectedNames<B> ? AlreadySelected<C["name"]> : unknown),
      ...options: {} extends Put<C> ? [options?: Put<C> & Drawing] : [options: Put<C> & Drawing]
    ) => View.Child<never, R2>
  }

/** A renderer view of one scene, with a surface of its own. `Canvas.scene(...).make({ size, view })` builds one. */
export interface Viewport<out L, out R> extends Sight {
  readonly logic: L
  readonly size: readonly [number, number] | "fill"
  readonly "~arcadekit/Requirements"?: (_: never) => R
}

/** A chainable nothing. The placement pass needs a view's `h.place` calls and none of its elements. */
const nothing: unknown = new Proxy(function sink() { return nothing }, {
  get: (_target, key) => key === Symbol.toPrimitive ? () => "" : nothing,
  apply: () => nothing
})

const pathOf = (parent: string, child: Child) =>
  `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}`

const childOf = (screen: AnyScreen, options: { readonly key?: unknown; readonly props?: Model } = {}): Child => ({
  scene: screen.scene,
  view: screen,
  ...(options.key !== undefined && { key: String(options.key) }),
  ...(options.props !== undefined && { props: options.props })
})

/**
 * Build a scene constructor for one host from its Effect UI component. Only the elements of `h` differ between an
 * HTML host, a canvas and a native one.
 */
export function host<V extends View.Elements>(define: Component.Define<V>) {
  return <S extends Shape, U, B, R>(logic: Logic<S, U, B, R>) => {
    const record = recordOf(logic)
    const compiled = compiledOf(logic.contract)
    if (!record || !compiled) throw new TypeError("Expected the logic of a Scene.simulation or Scene.local")
    const control = define({
      name: record.name, model: Schema.Struct({}), props: Props, message: Schema.Union([...raisable(compiled), Sent]), events: Sent
    }).logic({
      init: () => ({}),
      update: ($, message) => $.emit(
        Schema.is(Sent)(message) ? message : { _tag: "@arcadekit/scene" as const, path: $.props.path, message }
      )
    })

    return {
      make<A extends View.Content<Raises<S>, any>, const Also extends readonly AnyContract[] = readonly []>(options: {
        /** Scenes this view reads that its logic does not, such as this machine's camera. Each may be missing. */
        readonly uses?: Also
        /**
         * What this scene shows. It also runs once per commit **without drawing**, to learn which children it places,
         * and what it returns is thrown away then. So keep it free of side effects.
         */
        readonly view: (h: Helper<S, U, B, V, Also>, model: S["model"]) => A
      }): Screen<Logic<S, U, B, R>, R | Exclude<View.Requirements<A>, Provides<S, B>>, V> {
        /** What the commit asks: the view of each slot, and the local children this view adds. */
        const place = (at: Seen): Placement => {
          const drawn = new Map<string, Sight>()
          let placed: Child[] = []
          /** The surface `h.viewport` opened on this node, which the children drawn inside it sit on. */
          let surface: readonly [number, number] | undefined
          const children = new Proxy({}, {
            get: (_target, name) => {
              const ask = (screen: AnyScreen, given?: { readonly key?: unknown }) => {
                if (typeof name === "string" && screen?.scene) draw(drawn, name, given?.key, screen)
                return nothing
              }
              return Object.assign(ask, { each: ask })
            }
          })
          const helper = {
            key: at.key ?? undefined, tick: at.tick, props: at.props, seats: at.seats,
            get: byName(at.get), all: membersOf(at.all), ...otherState(at),
            actions: reading(compiled.ids, at.input), children, links: Object.fromEntries(at.links),
            viewport: (panel: Sight) => {
              // The panel draws the same node, so its own slots and placements belong to this one.
              const own = panel.surface?.(at.measured)
              surface = own ?? surface
              const within = panel.place({ ...at, ...(own && { surface: own }) })
              merge(drawn, within.drawn)
              placed = shared(placed, within.placed)
              return nothing
            },
            place: (screen: AnyScreen, given?: { readonly key?: unknown; readonly props?: Model }) => {
              placed.push(childOf(screen, given))
              return nothing
            }
          }
          options.view(
            new Proxy(helper, { get: (target, key) => key in target ? target[key as never] : nothing }) as never,
            at.model as S["model"]
          )
          return { drawn, placed, ...(surface && { surface }) }
        }

        const view = (h: View.WithTags<Tagged, Snapshot, V>) => {
          const snapshot = h.props
          const mount = mounts()
          const children = new Proxy({}, {
            get: (_target, name) => {
              const found = typeof name === "string" ? snapshot.children.get(name) ?? [] : []
              const show = (screen: AnyScreen, one: Snapshot, label: string | undefined) =>
                drawn(h, screen, named(one, label), mount)
              return Object.assign((screen: AnyScreen, given?: { readonly key?: unknown; readonly label?: string }) => {
                const one = given?.key === undefined ? found[0] : found.find(it => it.key === String(given.key))
                return one === undefined ? null : show(screen, one, given?.label)
              }, {
                each: (screen: AnyScreen, given?: { readonly label?: string }) =>
                  found.map(one => show(screen, one, given?.label))
              })
            }
          })
          const { predicted, confirmed } = otherState(snapshot)
          const helper = Object.create(h, {
            key: { value: compiled.keyOf(snapshot.key) },
            tick: { value: snapshot.tick },
            props: { value: snapshot.props },
            seats: { value: snapshot.seats },
            actions: { value: reading(compiled.ids, action => snapshot.input[action]) },
            get: { value: byName(snapshot.get) },
            all: { value: membersOf(snapshot.all) },
            predicted: { value: predicted },
            confirmed: { value: confirmed },
            children: { value: children },
            links: { value: Object.fromEntries(snapshot.links) },
            viewport: {
              value: (panel: AnyScreen, given?: { readonly label?: string }) =>
                (panel as unknown as Screen<unknown, never, V>).component(h as never, {
                  key: `viewport/${mount(snapshot.path, panel)}`,
                  props: given?.label === undefined ? snapshot : { ...snapshot, label: given.label },
                  onEmit: (event: Sent) => event as unknown as Tagged
                })
            },
            place: {
              value: (
                screen: AnyScreen, given?: { readonly key?: unknown; readonly props?: Model; readonly label?: string }
              ) => {
                const one = snapshot.placed.get(pathOf(snapshot.path, childOf(screen, given)))
                return one === undefined ? null : drawn(h, screen, named(one, given?.label), mount)
              }
            }
          }) as Helper<S, U, B, V, Also>
          return options.view(helper, snapshot.model as S["model"]) as View.Content<Tagged, never>
        }

        return { logic, scene: record, place, component: define(control).make({ view }) } as unknown as
          Screen<Logic<S, U, B, R>, R | Exclude<View.Requirements<A>, Provides<S, B>>, V>
      }
    }
  }
}

/** A child's snapshot with the name its parent gave its surface, when it gave one. */
const named = (snapshot: Snapshot, label: string | undefined) =>
  label === undefined ? snapshot : { ...snapshot, label }

const identities = new WeakMap<AnyScreen, number>()
let views = 0

/**
 * Name the components of one drawing. A node may be drawn by several views at once, so a component is one view of one
 * node: showing the same views in another order moves them, and showing another view replaces what was there.
 */
function mounts() {
  const seen = new Map<string, number>()
  return (path: string, screen: AnyScreen) => {
    if (!identities.has(screen)) identities.set(screen, ++views)
    const key = `${path}@${identities.get(screen)!}`
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    return nth === 0 ? key : `${key}+${nth}`
  }
}

/** Mount a child's component on its own committed node. */
const drawn = <V extends View.Elements>(
  h: View.WithTags<Tagged, Snapshot, V>, screen: AnyScreen, snapshot: Snapshot, mount: ReturnType<typeof mounts>
) => (screen as unknown as Screen<unknown, never, V>).component(h as never, {
  key: mount(snapshot.path, screen),
  props: snapshot,
  onEmit: (event: Sent) => event as unknown as Tagged
})

/** A view addresses a scene by its contract; the tree knows it by name. */
const byName = <A>(read: (scene: string, key?: string) => A) =>
  (scene: AnyContract | Contract<Shape>, key?: unknown) =>
    read(scene.name, key === undefined ? undefined : String(key))

/** `h.predicted` for the view of a local scene and `h.confirmed` for one inside a session, each by contract. */
export const otherState = ({ predicted, confirmed }: OtherState) => ({
  ...(predicted && { predicted: { get: byName(predicted.get), all: membersOf(predicted.all) } }),
  ...(confirmed && {
    confirmed: { model: confirmed.model, parts: confirmed.parts, get: byName(confirmed.get), all: membersOf(confirmed.all) }
  })
})

/** `$.input` for a view: an axis as its value, a button as whether it was down for any part of the tick. */
export function reading(ids: Readonly<Record<string, Action>>, value: (action: string) => number | undefined) {
  const read: Record<string, unknown> = {}
  for (const [name, action] of Object.entries(ids)) {
    if (action.control._tag === "Choice") continue
    Object.defineProperty(read, name, {
      enumerable: true,
      get: () => action.control._tag === "Axis" ? value(action.id) ?? 0 : (value(action.id) ?? 0) !== 0
    })
  }
  return read
}

/** One node of a committed tree, before its children are known. */
export interface Taken extends Omit<Snapshot, "children" | "placed"> {
  /** The entry of the parent's `children` this node came from. A placed child came from no entry. */
  readonly slot?: string
  readonly parent?: string
}

/** Every node of a committed tree as its view sees it, by path. */
export function snapshots(nodes: readonly Taken[]): ReadonlyMap<string, Snapshot> {
  const made = new Map<string, Snapshot & {
    readonly children: Map<string, Snapshot[]>
    readonly placed: Map<string, Snapshot>
  }>()
  for (const node of nodes) {
    const snapshot = { ...node, children: new Map<string, Snapshot[]>(), placed: new Map<string, Snapshot>() }
    made.set(node.path, snapshot)
    const above = node.parent === undefined ? undefined : made.get(node.parent)
    if (!above) continue
    if (node.slot === undefined) above.placed.set(node.path, snapshot)
    else above.children.set(node.slot, [...above.children.get(node.slot) ?? [], snapshot])
  }
  return made
}
