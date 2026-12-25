/**
 * HTML views of nodes. A view says how one class of nodes looks. It gets what the node offers, draws the nodes below it
 * with `h.nodes`, and answers a click with a button, a choice or an Effect that runs in the node like any handler.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Component, type View as UiView } from "effect/ui"
import type { Html } from "effect/ui/html"
import type { Pressable } from "../../input/actions.js"
import type { Current } from "../node/tree.js"
import { placeOf } from "../node/look.js"
import {
  type AnyMatch, type Around, type Drawable, find, type Frame, nameOf, type NeedsOf, type Needing, type Offered, placed, rootOf,
  settledOf, type Spot
} from "./views.js"

/** What a click does: press a button, make a choice, or run something in the node of the view. */
export type Doing = Pressable | Effect.Effect<unknown, never, Current | { readonly "~arcadekit/Node": string } | OnPage>
interface OnPage {
  readonly "~arcadekit/Node/OnPage": "Only a page can do this"
}

/** What a view asked for, on its way to its node. */
export const Raised = Schema.TaggedStruct("@arcadekit/raised", {
  source: Schema.String, node: Schema.Int, doing: Schema.Unknown
})
export type Raised = typeof Raised.Type

/** What the component of one view of one node is given. */
interface Given {
  readonly frame: Frame
  readonly spot: Spot
  /** The path of the node, for a tool or a test that looks for it on the page. */
  readonly path: string
  /** What a screen reader calls the surface of a renderer. */
  readonly label?: string | undefined
}
export const Props = Schema.declare<Given>((value): value is Given =>
  typeof value === "object" && value !== null && "spot" in value)

/** A view the page can show: an HTML one, or a renderer's with a surface of its own. */
export interface HtmlView<out R = never> extends Needing<R> {
  readonly type: string
  readonly component: unknown
}
/** The class a view shows, which a host needs to make a page of it. */
export interface Showing<out T> {
  readonly kind: T
}
type Shower = Component.Component<string, Given, {}, never, Raised, never, Html.Elements>

/** What to say about a view beside which one it is. */
export interface Labelled {
  /**
   * What a screen reader calls the surface of a renderer. A canvas has no text of its own, so name it here. Without a
   * name it goes by the class of its node.
   */
  readonly label?: string
}

type Child<R> = UiView.Child<never, R>

/** What an HTML view is given: the elements of the page, and what is around its node. */
export type HtmlHelper<Shape = unknown> = UiView.WithTags<Doing, {}, Html.Elements> & Around<Shape> & {
  /** A node elsewhere captures everything, so what this view raises is dropped. */
  readonly inert: boolean
  /** Show the nearest nodes below this one that have a view in this list, each where it stands in the tree. */
  readonly nodes: <const V extends readonly HtmlView<unknown>[]>(...views: V) => readonly Child<NeedsOf<V[number]>>[]
  /**
   * Show this same node with another view, such as one of a renderer. The canvas and the HTML around it are then two views
   * of one node.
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

/** What an HTML view needs beside nodes: what its mounted elements ask of the program. */
type HtmlNeeds<A> = A extends Effect.Effect<infer B, any, any> ? UiView.Requirements<B> : UiView.Requirements<A>

/** Build the constructor of HTML views from the component of a host. */
export function htmlViews(define: Component.Define<Html.Elements>) {
  return <const T extends Drawable, A extends UiView.Content<Doing, any> | Effect.Effect<UiView.Content<Doing, any>, never, any>>(
    type: T, view: (h: HtmlHelper<Offered<T>>, node: Offered<T>) => A
  ): HtmlView<HtmlNeeds<A>> & Showing<T> => {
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
        const mount = mounts()
        const show = (one: HtmlView<unknown>, at: Spot, where: string, { label }: Labelled = {}) =>
          (one.component as Shower)(h as never, {
            key: mount(at, one), props: { frame, spot: at, path: where, label }, onEmit: (event: Raised) => event as never
          })
        const helper = Object.create(h, Object.getOwnPropertyDescriptors({
          tick: shown.now.tick, seats: shown.seats, props: {}, inert: frame.inert(source, node),
          confirmed: settledOf(shown, node),
          nodes: (...views: HtmlView<unknown>[]) =>
            placed(found.tree, found.live, views, true).map(({ live, view: one }) =>
              show(one, { source, node: live.id }, join(source, placeOf(live)))),
          viewport: (one: HtmlView<unknown>, options?: Labelled) => show(one, spot, path, options),
          session(match: AnyMatch, one: HtmlView<unknown>, options?: Labelled) {
            const inner = placeOf(match["~arcadekit/Match"]), root = rootOf(frame, inner)
            return root ? show(one, root, join(inner, one.type), options) : null
          }
        })) as HtmlHelper
        return found.tree.read(found.live, shape => view(helper as never, shape)) as UiView.Content<Raised, never>
      }
    })
    return Object.freeze({ type: type.key, kind: type, component }) as never
  }
}

export const join = (source: string, path: string) => source === "" ? path : `${source}/${path}`
