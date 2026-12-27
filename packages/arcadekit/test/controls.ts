/** A page of controls that covers a corner of the window, and a player who uses it as the browser hears one. */
import { Effect, Layer } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { present, presentUntil, services } from "./surfaces.ts"

export const Pad = Input.actions("Ship", {
  Zoom: Input.axis(), Fire: Input.button(), Aim: Input.axis()
})
export const PadKeys = Input.bind(Pad, {
  Zoom: [Input.wheel("y")], Fire: [Input.pointerDown(), Input.key("Space")], Aim: [Input.pointer("x")]
})
type Inside = Effect.Effect<unknown, never, any>
export const list = (...all: readonly Inside[]) => Effect.all(all, { discard: true })

/** Canvas in a browser that cannot draw the elements that are in one. */
export const without = Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, ({ draw: { element: _, ...draw }, ...rest }) => ({ ...rest, draw }))).pipe(
  Layer.provideMerge(Canvas.layer)
)

/** A page over the whole of 400 by 200 pixels, whose surface has half as many units. */
export const opened = (make: (log: string[]) => Inside, input: readonly Input.Bound[] = [PadKeys, UI.DefaultKeys], options: Browser.Options = {}, renderer: Layer.Layer<Draw2D.Renderer2D> = Canvas.layer, size: Browser.SurfaceOptions["size"] = [200, 100]) =>
  Effect.gen(function*() {
    const log: string[] = []
    let aim = 0, zoom = 0
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.gen(function*() {
        yield* make(log)
        yield* Node.connect(Seat.anyone.pressed(Pad.Fire), () => Effect.sync(() => void log.push("fire")))
        yield* Node.process(Effect.map(Seat.of(Seat.first).read(Pad), all => {
          aim = all.Aim
          zoom += all.Zoom
        }))
      }) as Effect.Effect<void>
    }) {}
    const element = yield* Effect.acquireRelease(Effect.sync(() => {
      const element = document.createElement("div")
      element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px;display:grid"
      const style = document.createElement("style")
      style.textContent = "[data-arcadekit-surface]{width:400px;height:200px}"
      document.body.append(style, element)
      return { element, style }
    }), ({ element, style }) => Effect.sync(() => {
      style.remove()
      element.remove()
    })).pipe(Effect.map(({ element }) => element))
    const view = Browser.surface(Page, { size, label: "Ship" })
    const handle = yield* Browser.attach(view, element, options as never).pipe(Effect.provide([services, renderer, Input.layer(...input)]))
    const frame = Effect.andThen(handle.tick, Effect.sync(() => present(handle)))
    yield* presentUntil(handle, () => element.querySelector("canvas") !== null && element.querySelector("[data-arcadekit-control]") !== null)
    yield* frame
    const find = (selector: string) => element.querySelector<HTMLElement>(selector)!
    return { element, handle, log, frame, find, named: (name: string) => find(`[aria-label="${name}"]`), aim: () => aim, zoom: () => zoom, box: () => find("[data-arcadekit-surface]") }
  })

export const mouse = (type: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, y: number, buttons = 0) =>
  Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
    type, x, y, buttons, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 })
  } as never))
export const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number; id: number }[]) =>
  Effect.promise(async () => {
    // The browser keeps a move for its next frame, and the frames of a test are its own. So wait until the page has heard it,
    // or for a little while when the browser finds it too small to tell.
    const heard = new Promise<void>(resolve => {
      const names = { touchStart: ["pointerdown"], touchMove: ["pointermove"], touchEnd: ["pointerup", "pointercancel"] }[type]
      for (const name of names) window.addEventListener(name, () => resolve(), { once: true })
      setTimeout(resolve, 200)
    })
    await cdp().send("Input.dispatchTouchEvent", { type, touchPoints } as never)
    await heard
  })
export const keyboard = (keys: string) => Effect.promise(() => userEvent.keyboard(keys))
export const button = (log: string[], name: string, props: Partial<UI.ButtonProps> = {}) => Effect.gen(function*() {
  const made = yield* UI.Button.add(name, { label: name, ...props })
  yield* Node.connect(made.pressed, () => Effect.sync(() => void log.push(name)))
  return made
}) as Effect.Effect<Pick<UI.Handle, "now" | "pressed" | "focus">, never, any>
