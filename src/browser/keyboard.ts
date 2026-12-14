import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type * as Canvas from "./Canvas.js"

/** Only the focused canvas consumes shortcuts. Keyboard repeat never creates new intents. */
export function keyboard<D extends Scene.Spec>(
  canvas: HTMLCanvasElement, screen: Canvas.View<D>, limit: number, reset: () => void
) {
  const win = canvas.ownerDocument.defaultView!
  const bindings: [string, Input.Keys | Input.Key][] = Object.entries(screen.bindings ?? {})
  const presses = new Map(Object.entries(screen.onPress ?? {})) as Map<string, Scene.Intent<D>>
  const codes = new Set(presses.keys())
  for (const [, binding] of bindings) {
    if (binding._tag === "Keys") {
      codes.add(binding.negative)
      codes.add(binding.positive)
    } else codes.add(binding.code)
  }

  const held = new Set<string>()
  const pending: Scene.Intent<D>[] = []
  let overflow = false
  const down = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || !codes.has(e.code)) return
    e.preventDefault()
    if (e.repeat || held.has(e.code)) return
    held.add(e.code)
    const intent = presses.get(e.code)
    if (intent) {
      if (pending.length < limit) pending.push(intent)
      else overflow = true
    }
  }
  const up = (e: KeyboardEvent) => { held.delete(e.code) }
  const clear = () => {
    pending.length = 0
    overflow = false
    held.clear()
    reset()
  }
  const focus = () => canvas.focus({ preventScroll: true })
  const addedTabIndex = !canvas.hasAttribute("tabindex")
  let disposed = false
  if (addedTabIndex) canvas.tabIndex = 0
  canvas.addEventListener("pointerdown", focus)
  canvas.addEventListener("keydown", down)
  canvas.addEventListener("keyup", up)
  canvas.addEventListener("blur", clear)
  win.addEventListener("blur", clear)
  canvas.ownerDocument.addEventListener("visibilitychange", clear)

  return {
    sample() {
      const input = Object.fromEntries(bindings.map(([name, b]) => [name, b._tag === "Keys"
        ? Number(held.has(b.positive)) - Number(held.has(b.negative))
        : held.has(b.code)]))
      return input as Partial<Scene.Controls<D>>
    },
    pending,
    get overflow() { return overflow },
    dispose() {
      if (disposed) return
      disposed = true
      canvas.removeEventListener("pointerdown", focus)
      canvas.removeEventListener("keydown", down)
      canvas.removeEventListener("keyup", up)
      canvas.removeEventListener("blur", clear)
      win.removeEventListener("blur", clear)
      canvas.ownerDocument.removeEventListener("visibilitychange", clear)
      if (addedTabIndex) canvas.removeAttribute("tabindex")
    }
  }
}
