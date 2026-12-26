/**
 * The surface of nodes that draw themselves: one box on the page with a canvas in it for each renderer that needs one of
 * its own. A canvas opens at the first drawing that asks for it, so a page can add a world long after its menu.
 */
import * as Effect from "effect/Effect"
import * as FiberSet from "effect/FiberSet"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { Mount, type View as UiView } from "effect/ui"
import { Html } from "effect/ui/html"
import type { PanelSize, Size } from "../../browser/Renderer.js"
import { hold } from "../canvas.js"
import type { Surfaced } from "./paint.js"
import { checked, control, type Drawn, failing, opened, type Shows, surfaced } from "./painting.js"
import { type Sheet, sheets } from "./scene.js"
import { type Labelled, Props, Raised, type Showing } from "./screen.js"
import { type Drawable, find, type Frame, nameOf, type Spot } from "./views.js"

export interface SurfaceOptions extends Labelled {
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
}

/** What a surface shows of its node now. Nothing, once the node is gone. */
function shown(frame: Frame, { source, node }: Spot, alpha: number, size: Size): readonly Sheet[] {
  const found = find(frame.sources.get(source)?.now.game, node)
  return found ? found.tree.read(found.live, () => sheets(found.live, { alpha, size })) : []
}

type Canvas = (sheet: Pick<Sheet, "nodes" | "behind"> | undefined, frame: Drawn) => void

/** Keep one canvas in the box for each renderer that opens its own. */
const Surface = Mount.make(
  "ArcadeKitSurface",
  { args: { shown: Schema.Unknown, options: Schema.Unknown } },
  (box: HTMLElement, args, changes) => {
    const { type, size, crossfadeMs } = args.options as Made
    const put = hold(box, size)
    return surfaced(box, args.shown as Shows, Stream.map(changes, next => next.shown as Shows), { type, size }, ({ registry, sized }) =>
      Effect.gen(function*() {
        const canvases = new Map<Sheet["open"], Canvas | "opening">()
        const fork = yield* FiberSet.makeRuntime<Scope.Scope>()
        const add = ({ open, flat }: Sheet) => {
          canvases.set(open, "opening")
          fork(Effect.gen(function*() {
            const canvas = yield* Effect.acquireRelease(Effect.sync(() => put(flat)), one => Effect.sync(() => one.remove()))
            const device = yield* opened(canvas, { type, size }, open(canvas, sized(), crossfadeMs, registry.host))
            // No node has this number, which stands for a picture with nothing in it.
            canvases.set(open, (sheet, frame) => device.present(sheet?.nodes ?? [], sheet?.behind ?? -1, frame))
          }).pipe(Effect.catchCause(cause => failing(registry, type, cause))))
        }
        return frame => {
          const now = shown(frame.frame, frame.spot, frame.at.alpha, frame.size)
          for (const sheet of now) if (!canvases.has(sheet.open)) add(sheet)
          for (const [open, canvas] of canvases) {
            if (canvas !== "opening") canvas(now.find(sheet => sheet.open === open), frame)
          }
        }
      }))
  }
)

interface Made extends Required<Omit<SurfaceOptions, "label">> {
  readonly type: string
}

export function surface<const T extends Drawable>(
  type: T, { size, crossfadeMs = 0, label: named }: SurfaceOptions
): Surfaced<unknown> & Showing<T> {
  checked(size, crossfadeMs)
  const options: Made = { type: type.key, size, crossfadeMs }
  const component = Html.component(control(type.key)).make({
    view: (h: UiView.WithTags<Raised, typeof Props.Type, Html.Elements>) => {
      const { spot, label = named ?? type.key, path } = h.props
      return h.span
        .key(`surface/${nameOf(spot)}`)
        .attrs({ role: "group", "aria-label": label, "data-node": path, "data-arcadekit-surface": "", tabindex: "0" })
        .onMount(Surface({ shown: h.props, options })) as unknown as UiView.Content<Raised, never>
    }
  })
  return Object.freeze({
    type: type.key, kind: type, size, component,
    paint: (frame: Frame, spot: Spot, { alpha = 1 } = {}, on: Size = size === "fill" ? [0, 0] : size) =>
      shown(frame, spot, alpha, on).flatMap(({ nodes }) => nodes)
  })
}
