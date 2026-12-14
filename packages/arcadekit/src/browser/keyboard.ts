import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type * as Renderer from "./Renderer.js"

/** Only the focused canvas consumes shortcuts. Keyboard repeat never creates new intents. */
export function keyboard<D extends Scene.Spec, T = never>(
  canvas: HTMLCanvasElement,
  screen: Renderer.Controls<D> & { readonly onTransition?: Readonly<Record<string, T>> },
  limit: number,
  reset: () => void
) {
  const win = canvas.ownerDocument.defaultView!
  let bindings: [string, Input.Keys | Input.Key][]
  let presses: Map<string, Scene.Intent<D>>
  let moves: Map<string, T>
  let codes: Set<string>
  const held = new Set<string>()
  const pending: Array<{ action: Scene.Intent<D> } | { transition: T }> = []
  let overflow = false
  let suspended = false
  const down = (e: KeyboardEvent) => {
    if (suspended || e.ctrlKey || e.altKey || e.metaKey || !codes.has(e.code)) return
    e.preventDefault()
    if (e.repeat || held.has(e.code)) return
    held.add(e.code)
    const intent = presses.get(e.code)
    const move = moves.get(e.code)
    if (!intent && !move) return
    if (pending.length >= limit) overflow = true
    else if (intent) pending.push({ action: intent })
    else if (move) pending.push({ transition: move })
  }
  const up = (e: KeyboardEvent) => { held.delete(e.code) }
  const clearInput = () => {
    pending.length = 0
    overflow = false
    held.clear()
  }
  const bind = (panel: typeof screen) => {
    clearInput()
    bindings = Object.entries(panel.bindings ?? {})
    presses = new Map(Object.entries(panel.onPress ?? {})) as Map<string, Scene.Intent<D>>
    moves = new Map(Object.entries(panel.onTransition ?? {})) as Map<string, T>
    codes = new Set([...presses.keys(), ...moves.keys()])
    for (const [, binding] of bindings) {
      if (binding._tag === "Keys") {
        codes.add(binding.negative)
        codes.add(binding.positive)
      } else codes.add(binding.code)
    }
  }
  bind(screen)
  const clear = () => {
    clearInput()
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
    bind,
    suspend(value: boolean) {
      suspended = value
      clear()
    },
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
