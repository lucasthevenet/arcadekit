/**
 * HTML views of nodes. A view says how one class of nodes looks. It gets what the node offers, draws the nodes below it
 * with `h.nodes`, and answers a click with a button, a message of the player or an Effect that runs in the node like any handler.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { Component, type View as UiView } from "effect/ui"
import type { Html } from "effect/ui/html"
import type { Action, Axis, Pressable, Vector } from "../../input/actions.js"
import type { Act } from "../../input/frame.js"
import type { Accepts, Announces, Later, Listens, OnPage } from "../../Node.js"
import type { Current, Making, Wiring } from "../node/tree.js"
import { placeOf } from "../node/look.js"
import { type Cursor, firstMark, itemMark, mark, type Now } from "./cursors.js"
import { holdMark, type Holds } from "./holding.js"
import {
  type AnyMatch, type Around, type Drawable, find, type Frame, nameOf, type NeedsOf, type Needing, type Offered, pathIn, placed,
  rootOf, settledOf, type Spot
} from "./views.js"

type Above = { readonly "~arcadekit/Node": string }
/** What no click can give: a place to declare state, a scope, and what only a game lists. */
type Refused = Making | Wiring | Scope.Scope | Listens<any> | Announces<any> | Accepts<any>
type NeedOf<A> = A extends Effect.Effect<any, any, infer R> ? unknown extends R ? never : R : never
type EachNeed<A> = A extends (...args: never) => infer B ? NeedOf<B> : NeedOf<A>
/** What the Effects that a node offers, and those its methods give, need beside what every node of a page has. */
export type Extra<Shape> = Beside<{ readonly [K in keyof Shape]: EachNeed<Shape[K]> }[keyof Shape]>
type Beside<R> = R extends Current | Above | OnPage | Refused ? never
  : R extends Later<infer A> ? [A] extends [OnPage | Refused] ? never : R : R
/** The part of it that the program has to provide. The nodes above are there already. */
export type ServicesOf<R> = R extends Later<infer A> ? A extends Above ? never : A : R

/**
 * What a click does: press a button, send a `Message.player`, or run something in the node of the view. An Effect of the node may
 * need a service of the program, which the view then asks for. An Effect from elsewhere has to find its service in `make`.
 */
export type Doing<Shape = unknown> = Act | Effect.Effect<unknown, never, Current | Above | OnPage | Extra<Shape>>

/** What a view asked for, on its way to its node. */
export const Raised = Schema.TaggedStruct("@arcadekit/raised", {
  source: Schema.String, node: Schema.Int, doing: Schema.Unknown
})
export type Raised = typeof Raised.Type

/** What the component of one view of one node is given. */
export interface Given {
  readonly frame: Frame
  readonly spot: Spot
  /** The path of the node, for a tool or a test that looks for it on the page. */
  readonly path: string
  /** What a screen reader calls a surface. */
  readonly label?: string | undefined
}
export const Props = Schema.declare<Given>((value): value is Given =>
  typeof value === "object" && value !== null && "spot" in value)

/** What the page can show: a view in HTML, or a surface. */
export interface HtmlView<out R = never> extends Needing<R> {
  readonly type: string
  readonly component: unknown
}
/** The class a view shows, which a host needs to make a page of it. */
export interface Showing<out T> {
  readonly kind: T
}
export type Shower = Component.Component<string, Given, {}, never, Raised, never, Html.Elements>

/** What to say about a view beside which one it is. */
export interface Labelled {
  /**
   * What a screen reader calls a surface. A canvas has no text of its own, so name it here. Without a
   * name it goes by the class of its node.
   */
  readonly label?: string
}

/** The attribute of an element that holds an action. */
export type Holdable = { readonly [K in typeof holdMark]: string }
/** The attributes of an element that stands for an item of a cursor. */
export type Item = Readonly<Record<string, string>>
type Child<R> = UiView.Child<never, R>

/** What an HTML view is given: the elements of the page, and what is around its node. */
export type HtmlHelper<Shape = unknown> = UiView.WithTags<Doing<Shape>, {}, Html.Elements> & Around<Shape> & {
  /** A node elsewhere captures everything, so what this view raises is dropped. */
  readonly inert: boolean
  /**
   * Hold an action with an element, from when a pointer goes down on it until that pointer lifts, wherever it goes. Write
   * `h.button.attrs(h.hold(Pad.Brake))`. Space and Enter hold a button too while the element has the focus.
   *
   * An axis stands where the pointer is across the element: 0 in the middle, and -1 and 1 at the left and the right edge,
   * or with `along: "y"` at the upper and the lower one. A vector goes both ways: it points from the middle of the element to
   * the pointer, and is 1 long at an edge and beyond it.
   */
  readonly hold: {
    (action: Pressable | Action<string, Vector>): Holdable
    (action: Action<string, Axis>, options?: { readonly along?: "x" | "y" }): Holdable
  }
  /**
   * Let an element stand for an item of a `UI.cursor`: `h.button.attrs(h.item(menu, "play"))`. A mouse over it, its focus and
   * a click are then those of the cursor, and it has the attribute `data-cursor` while the cursor is at it. An item that the
   * cursor does not list now is `aria-disabled`.
   *
   * With `click: "go"` a mouse that passes does nothing, a click goes there, and a click on the item at the cursor chooses it.
   */
  readonly item: <Id extends string>(cursor: Cursor<Id>, id: NoInfer<Id>, options?: { readonly click?: "choose" | "go" }) => Item
  /** Show the nearest nodes below this one that have a view in this list, each where it stands in the tree. */
  readonly nodes: <const V extends readonly HtmlView<unknown>[]>(...views: V) => readonly Child<NeedsOf<V[number]>>[]
  /**
   * Show this same node once more, such as with its surface. The canvas and the HTML around it are then two views of one
   * node.
   */
  readonly viewport: <R>(view: HtmlView<R>, options?: Labelled) => Child<R>
  /** Show the game of a session, with a view of the root of that game. Nothing, while there is no match. */
  readonly session: <R>(match: AnyMatch, view: HtmlView<R>, options?: Labelled) => Child<R>
}

const identities = new WeakMap<object, number>()
let views = 0

/**
 * Name the components of one drawing. A node may be drawn by several views at once, so a component is one view of one
 * node: showing the same views in another order moves them, and showing another view replaces what was there.
 */
function mounts() {
  const seen = new Map<string, number>()
  return (spot: Spot, view: HtmlView<unknown>) => {
    if (!identities.has(view)) identities.set(view, ++views)
    const key = `${nameOf(spot)}@${identities.get(view)!}`
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    return nth === 0 ? key : `${key}+${nth}`
  }
}

export type Drawn<Shape> = UiView.Content<Doing<Shape>, any>
/** What an HTML view needs beside nodes: what its mounted elements ask of the program. */
export type HtmlNeeds<A> = A extends Effect.Effect<infer B, any, any> ? UiView.Requirements<B> : UiView.Requirements<A>

/** Build the constructor of HTML views from the component of a host. */
export function htmlViews(define: Component.Define<Html.Elements>) {
  return <const T extends Drawable, A extends Drawn<Offered<T>> | Effect.Effect<Drawn<Offered<T>>, never, any>>(
    type: T, view: (h: HtmlHelper<Offered<T>>, node: Offered<T>) => A
  ): HtmlView<HtmlNeeds<A> | ServicesOf<Extra<Offered<T>>>> & Showing<T> => {
    const control = define({
      name: type.key, model: Schema.Struct({}), props: Props, message: Schema.Unknown as Schema.Codec<Raised>, events: Raised
    }).logic({
      init: () => ({}),
      update: ($, message) => $.emit(Schema.is(Raised)(message) ? message
        : { _tag: "@arcadekit/raised" as const, ...$.props.spot, doing: message })
    })
    const component = define(control).make({
      view: (h: UiView.WithTags<Raised, Given, Html.Elements>): UiView.Content<Raised, never> => {
        const { frame, spot, path } = h.props, { source, node } = spot
        const shown = frame.sources.get(source), found = find(shown?.now.game, node)
        // The page draws in its own time, and the node may be gone by then.
        if (!shown || !found) return h.text("")
        const mount = mounts(), menus = new Map<Cursor<any>, Now>()
        const show = (one: HtmlView<unknown>, at: Spot, where: string, { label }: Labelled = {}) =>
          (one.component as Shower)(h as never, {
            key: mount(at, one), props: { frame, spot: at, path: where, label }, onEmit: (event: Raised) => event as never
          })
        const helper = Object.create(h, Object.getOwnPropertyDescriptors({
          tick: shown.now.tick, seats: shown.seats, props: {}, inert: frame.inert(source, node),
          confirmed: settledOf(shown, node),
          hold: (action: Holds["action"], options?: { readonly along?: "x" | "y" }): Holdable =>
            ({ [holdMark]: frame.holding.mark(spot, { action, along: options?.along }) }),
          item(of: Cursor<string>, id: string, { click = "choose" }: { readonly click?: "choose" | "go" } = {}): Item {
            const { "~arcadekit/UI/Cursor": cursor } = of, now = menus.get(of) ?? cursor.now(), usable = now.usable.has(id)
            menus.set(of, now)
            return {
              [itemMark]: mark(cursor.node, id), tabindex: usable && !frame.inert("", cursor.node.id) ? "0" : "-1",
              ...(click === "go" && { [firstMark]: "" }), ...(now.at?.id === id && { "data-cursor": "" }), ...(!usable && { "aria-disabled": "true" })
            }
          },
          nodes: (...views: HtmlView<unknown>[]) =>
            placed(found.live, views).map(({ live, view: one }) =>
              show(one, { source, node: live.id }, join(pathIn(source), placeOf(live)))),
          viewport: (one: HtmlView<unknown>, options?: Labelled) => show(one, spot, path, options),
          session(match: AnyMatch, one: HtmlView<unknown>, options?: Labelled) {
            const holder = match["~arcadekit/Match"], root = rootOf(frame, holder, found.live)
            return root ? show(one, root, join(placeOf(holder), one.type), options) : h.text("")
          }
        })) as HtmlHelper
        return found.tree.read(found.live, shape => view(helper as never, shape)) as UiView.Content<Raised, never>
      }
    })
    return Object.freeze({ type: type.key, kind: type, component }) as never
  }
}

export const join = (source: string, path: string) => source === "" ? path : `${source}/${path}`
