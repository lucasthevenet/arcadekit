import * as Effect from "effect/Effect"
import type * as Input from "../Input.js"
import { Closed, InputFull } from "../internal/errors.js"
import { profiles } from "./profiles.js"

export function attach<L extends Input.Layout, C>(
  canvas: HTMLCanvasElement, layout: L, profile: Input.Mapping<L, C>, limit: number, reset: () => void
) {
  return Effect.acquireRelease(Effect.sync(() => {
    const mapping = profiles<L, C, C>(layout, profile, limit, next => surface.bind(next), message => message)
    const surface = devices(canvas, mapping.controller, reset)
    return {
      input: mapping.settings,
      clear: surface.clear,
      suspend: surface.suspend,
      sample: surface.sample,
      dispose() {
        mapping.close()
        surface.dispose()
      }
    }
  }), handle => Effect.sync(handle.dispose))
}

/** One set of listeners per surface. The active controller may change between ticks. */
export function devices<L extends Input.Layout, C>(
  canvas: HTMLCanvasElement, initial: Input.Controller<L, C>, reset: () => void
) {
  const doc = canvas.ownerDocument
  const win = doc.defaultView!
  const addedTabIndex = !canvas.hasAttribute("tabindex")
  const contacts = new Set<number>()
  const listeners = new AbortController()
  const { signal } = listeners
  let current = initial
  let suspended = false
  let away = false
  let previousTouchAction: string | undefined

  function touchAction(enabled: boolean) {
    if (enabled && previousTouchAction === undefined) {
      previousTouchAction = canvas.style.touchAction
      canvas.style.touchAction = "none"
    } else if (!enabled && previousTouchAction !== undefined) {
      canvas.style.touchAction = previousTouchAction
      previousTouchAction = undefined
    }
  }

  function clear() {
    current.clear()
    for (const id of contacts) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    contacts.clear()
  }
  function pause() {
    clear()
    reset()
  }
  const inactive = () => suspended || away || doc.hidden

  function down(event: KeyboardEvent) {
    if (inactive() || event.isComposing || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
      !current.devices.keys.has(event.code)) return
    event.preventDefault()
    if (!event.repeat) current.key(event.code, true)
  }

  function pointer(event: PointerEvent) {
    if (inactive()) return
    const id = event.pointerId
    const device = event.pointerType === "touch" ? "touch" : event.pointerType === "pen" ? "pen" : "mouse"
    if (event.type === "pointerdown") canvas.focus({ preventScroll: true })
    const { touch, mouse, pointer } = current.devices
    if (device === "touch" ? !touch : !mouse && !pointer) return
    const type = event.type === "pointerdown" ? "down" : event.type === "pointermove" ? "move"
      : event.type === "pointerup" ? "up" : "cancel"
    if (type === "down") {
      contacts.add(id)
      if ((event.buttons & mouse) || device === "touch") event.preventDefault()
      // A synthetic event, or a device that was already released, has no capturable pointer.
      try { canvas.setPointerCapture(id) } catch { /* continue receiving events inside the surface */ }
    } else if (event.type === "pointerleave") {
      if (contacts.has(id) && canvas.hasPointerCapture(id)) return
    } else if (!contacts.has(id) && (type !== "move" || device === "touch" || event.buttons)) {
      return
    }
    if (type === "up" || type === "cancel") contacts.delete(id)
    const rect = canvas.getBoundingClientRect()
    current.pointer({
      id, type, device, buttons: event.buttons,
      x: rect.width ? (event.clientX - rect.left) / rect.width : 0.5,
      y: rect.height ? (event.clientY - rect.top) / rect.height : 0.5,
      dx: event.movementX, dy: event.movementY
    })
  }

  function wheel(event: WheelEvent) {
    if (inactive() || !current.devices.wheel || doc.activeElement !== canvas || event.ctrlKey) return
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1
    current.wheel(event.deltaX * unit, event.deltaY * unit)
  }

  function gamepads() {
    if (!current.devices.pads.size || doc.activeElement !== canvas || !win.navigator.getGamepads) return []
    try {
      return win.navigator.getGamepads()
    } catch {
      // A Permissions Policy can forbid the Gamepad API in embedded games.
      return []
    }
  }

  if (addedTabIndex) canvas.tabIndex = 0
  touchAction(current.devices.touch)
  canvas.addEventListener("keydown", down, { signal })
  canvas.addEventListener("keyup", e => current.key(e.code, false), { signal })
  for (const event of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerleave", "lostpointercapture"] as const) {
    canvas.addEventListener(event, pointer, { signal })
  }
  canvas.addEventListener("wheel", wheel, { signal, passive: false })
  canvas.addEventListener("contextmenu", e => {
    if (!inactive() && (current.devices.mouse & 2)) e.preventDefault()
  }, { signal })
  canvas.addEventListener("blur", pause, { signal })
  win.addEventListener("blur", () => { away = true; pause() }, { signal })
  win.addEventListener("focus", () => { away = false }, { signal })
  doc.addEventListener("visibilitychange", pause, { signal })

  return {
    clear,
    bind(next: Input.Controller<L, C>) {
      clear()
      current = next
      current.clear()
      touchAction(next.devices.touch)
    },
    suspend(value: boolean) {
      suspended = value
      pause()
    },
    sample: Effect.suspend<Input.Frame<L, C>, Closed | InputFull, never>(() => {
      if (signal.aborted) return Effect.fail(new Closed())
      try {
        return Effect.succeed(current.sample(inactive() ? [] : gamepads()))
      } catch (error) {
        if (error instanceof InputFull) return Effect.fail(error)
        throw error
      }
    }),
    dispose() {
      listeners.abort()
      clear()
      touchAction(false)
      if (addedTabIndex) canvas.removeAttribute("tabindex")
    }
  }
}
