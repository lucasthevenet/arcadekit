/**
 * The surface of nodes that draw themselves: one box on the page with a canvas in it for each renderer that needs one of
 * its own. A canvas opens at the first drawing that asks for it, so a page can add a world long after its menu.
 */
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FiberSet from "effect/FiberSet"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { Mount, type View as UiView } from "effect/ui"
import { BrowserHost, Html } from "effect/ui/html"
import type { PanelSize, Size } from "../../browser/Renderer.js"
import { hold } from "../canvas.js"
import { contextOf, type Live } from "../node/tree.js"
import { placeOf } from "../node/look.js"
import { checked, control, failing, opened, Painting, type Shows, surfaced, type Timing } from "./painting.js"
import { elements, type Mounts } from "./elements.js"
import { type Host, hostIn } from "./host.js"
import type { Settled } from "./layout.js"
import type { Screen, Seen } from "./paged.js"
import { controls, type Sheet, sheets } from "./scene.js"
import { Shading } from "./shading.js"
import { type Given, type HtmlView, type Labelled, Props, Raised, type Showing, type Shower } from "./screen.js"
import { type Drawable, find, type Frame, nameOf, type Offered, type Spot } from "./views.js"

/** A view of the page that is a surface. */
export interface Surfaced<out N, out R = never> extends HtmlView<R> {
  readonly size: PanelSize
  /** What it draws at one moment, without a surface, for a test. */
  readonly paint: (frame: Frame, spot: Spot, at?: Partial<Timing>, size?: Size) => readonly N[]
  /** The controls it shows then, back to front. */
  readonly controls: (frame: Frame, spot: Spot, at?: Partial<Timing>, size?: Size) => readonly Settled[]
}

export interface SurfaceOptions<in Shape = never> extends Labelled {
  /**
   * A fixed size in logical units, such as `[1280, 720]`, or `"fill"` to take the room around it, or the size the page's
   * CSS gives it.
   */
  readonly size: PanelSize
  /**
   * Milliseconds to blend from what another node drew at the back before. Only Canvas 2D can do this. The other renderers
   * fail with `Renderer.Unavailable`.
   */
  readonly crossfadeMs?: number
  /**
   * Draw nothing before the node says so, such as when the pictures of `Node.load` are there. It is asked before each
   * displayed frame until it says yes once. The devices open meanwhile.
   */
  readonly until?: (node: Shape) => boolean | Effect.Effect<boolean, never, any>
}

/** Look at the node of a surface as it is now. Nothing, once the node is gone. */
function looked<A>(
  frame: Frame, { source, node }: Spot, { alpha = 1, cost = 0, gpuCost }: Partial<Timing>, size: Size,
  what: (live: Live, at: Seen, screen: Screen) => A
): A | undefined {
  const found = find(frame.sources.get(source)?.now.game, node)
  if (!found) return undefined
  const { tree, live } = found, host = hostIn(tree)
  if (host) host.past = frame.past
  try {
    return what(live, { alpha, size }, { size, cost, gpuCost })
  } finally {
    if (host) host.past = undefined
  }
}

/** What a surface draws, for the canvases of `on`. Without a page to use its controls it is only drawn. */
const shown = (frame: Frame, spot: Spot, at: Partial<Timing>, size: Size, starts: (live: Live) => boolean, on?: object, inside?: Host["elements"]) =>
  looked(frame, spot, at, size, (live, at, screen) => {
    const ready = starts(live), page = hostIn(live.tree), hands = page?.hands
    if (on) page?.pointing.shows(on, live, size)
    let controls: readonly Settled[] = []
    const placed = (all: readonly Settled[]) => {
      controls = all
      hands?.show(on ?? live, live, size, all)
    }
    return { ready, sheets: live.tree.read(live, () => sheets(live, at, screen, ready, placed, inside)), controls, hands }
  }) ?? { ready: true, sheets: [], controls: [], hands: undefined }

/** How many pieces of HTML were shown so far. Each needs a name of its own on the page. */
let islands = 0
type Canvas = Effect.Success<ReturnType<typeof opened>>

/** Keep one canvas in the box for each renderer that opens its own. */
const Surface = Mount.make(
  "ArcadeKitSurface",
  { args: { shown: Schema.Unknown, options: Schema.Unknown } },
  (box: HTMLElement, args, changes) => {
    const { type, size, crossfadeMs, starts } = args.options as Made
    const { put, over, held, into, stop } = hold(box, size)
    return surfaced(box, args.shown as Shows, Stream.map(changes, next => next.shown as Shows), { type, size }, ({ registry, sized }) =>
      Effect.gen(function*() {
        let using: ReturnType<typeof elements> | undefined, end = () => {}
        const shading = new Shading()
        yield* Effect.addFinalizer(() => Effect.sync(() => {
          end()
          stop()
          shading.close()
        }))
        const canvases = new Map<Sheet["open"], Canvas | "opening">()
        // The devices open later than the page starts to draw this surface, but they close after it stopped.
        const devices = yield* Scope.fork(yield* Effect.scope)
        const fork = yield* FiberSet.makeRuntime<Scope.Scope>()
        const add = ({ open, flat, holds }: Sheet) => {
          canvases.set(open, "opening")
          const made = put(flat)
          // It moves only once, because an element that moves loses the focus and what is loaded in it.
          if (holds && !held() && !using) into(made)
          fork(Effect.gen(function*() {
            const canvas = yield* Effect.acquireRelease(Effect.succeed(made), one => Effect.sync(() => one.remove()))
            canvases.set(open, yield* opened(canvas, { type, size }, open(canvas, sized(), crossfadeMs, registry.host)))
          }).pipe(Scope.provide(devices), Effect.catchCause(cause => failing(registry, type, cause))))
        }
        let latest: Frame
        /** Show HTML that a node wrote, as the page shows a view of its own. */
        const mounts: Mounts = (into, { view, of }) => {
          const spot = { source: "", node: of.id }, path = placeOf(of), scope = Scope.makeUnsafe()
          const given = (): Given => ({ frame: latest, spot, path })
          let root: { readonly setProps: (props: Given) => void } | undefined, last = latest
          fork(BrowserHost.mountEffect(view.component as Shower, given(), into, { onEmit: registry.raise, head: false, key: `island/${of.id}/${++islands}` }).pipe(
            Effect.map(made => {
              root = made
              last = latest
              made.setProps(given())
            }),
            Effect.provideService(Painting, registry), Effect.provideContext(contextOf(of)), Scope.provide(scope),
            Effect.catchCause(cause => failing(registry, type, cause))
          ))
          return {
            show() {
              if (last === latest) return
              last = latest
              root?.setProps(given())
            },
            close: () => void fork(Scope.close(scope, Exit.void))
          }
        }
        return frame => {
          latest = frame.frame
          const costs = [...canvases.values()].flatMap(one => one === "opening" ? [] : one.gpuCost() ?? [])
          // The canvases of one surface share the card, so together they took this long.
          const gpuCost = costs.length > 0 ? costs.reduce((all, one) => all + one) : undefined
          const { ready, sheets, controls, hands } = shading.during(() =>
            shown(frame.frame, frame.spot, { ...frame.at, gpuCost }, frame.size, starts, box, held() && using?.element))
          for (const sheet of sheets) if (!canvases.has(sheet.open)) add(sheet)
          if (!ready) return
          if (hands && !using && controls.length > 0) {
            const made = using = elements(over, box, hands, mounts)
            end = () => {
              made.close()
              hands.hide(box)
            }
          }
          using?.sync(controls, frame.size, held())
          for (const [open, canvas] of canvases) {
            if (canvas === "opening") continue
            const sheet = sheets.find(sheet => sheet.open === open)
            // No node has this number, which stands for a picture with nothing in it.
            canvas.present(sheet?.nodes ?? [], sheet?.behind ?? -1, frame)
          }
        }
      }))
  }
)

interface Made extends Required<Omit<SurfaceOptions, "label" | "until">> {
  readonly type: string
  /** Whether a node is drawn yet. It stays so, whatever `until` says later. */
  readonly starts: (live: Live) => boolean
}

export function surface<const T extends Drawable>(
  type: T, { size, crossfadeMs = 0, label: named, until }: SurfaceOptions<Offered<T>>
): Surfaced<unknown> & Showing<T> {
  checked(size, crossfadeMs)
  const begun = new WeakSet<Live>()
  const starts = (live: Live) => {
    if (until && !begun.has(live) && live.tree.read(live, until)) begun.add(live)
    return !until || begun.has(live)
  }
  const options: Made = { type: type.key, size, crossfadeMs, starts }
  const component = Html.component(control(type.key)).make({
    view: (h: UiView.WithTags<Raised, typeof Props.Type, Html.Elements>) => {
      const { spot, label = named ?? type.key, path } = h.props
      return h.span
        .key(`surface/${nameOf(spot)}`)
        .attrs({ role: "group", "aria-label": label, "data-node": path, "data-arcadekit-surface": "", tabindex: "0" })
        .onMount(Surface({ shown: h.props, options })) as unknown as UiView.Content<Raised, never>
    }
  })
  const fixed: Size = size === "fill" ? [0, 0] : size
  return Object.freeze({
    type: type.key, kind: type, size, component,
    paint: (frame: Frame, spot: Spot, at = {}, on = fixed) => shown(frame, spot, at, on, starts).sheets.flatMap(({ nodes }) => nodes),
    controls: (frame: Frame, spot: Spot, at = {}, on = fixed) =>
      looked(frame, spot, at, on, (live, at, screen) => {
        const all = live.tree.read(live, () => controls(live, at, screen))
        hostIn(live.tree)?.hands.show(live, live, on, all)
        return all
      }) ?? []
  })
}
