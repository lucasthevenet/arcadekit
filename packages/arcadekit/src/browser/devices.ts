import * as Effect from "effect/Effect"
import * as Input from "../Input.js"
import { Closed, InputFull } from "../internal/errors.js"
import * as Option from "effect/Option"

/** The host shares gamepad observations. Keyboard and pointer events remain surface-relative. */
export function live(win: Window): Input.Devices["Service"] {
  const readers = new Set<Input.Receiver>()
  let frame: number | undefined
  function gamepads() {
    try { return win.navigator?.getGamepads?.() ?? [] }
    catch { return [] } // An embedded document can lack permission to access gamepads.
  }
  function poll() {
    const pads = gamepads()
    for (const reader of readers) reader.poll(pads)
    frame = win.requestAnimationFrame(poll)
  }
  return {
    gamepads,
    listen(reader, options) {
      if (options?.gamepad === false) return () => {}
      readers.add(reader)
      if (frame === undefined && typeof win.navigator?.getGamepads === "function") frame = win.requestAnimationFrame(poll)
      return () => {
        readers.delete(reader)
        if (!readers.size && frame !== undefined) {
          win.cancelAnimationFrame(frame)
          frame = undefined
        }
      }
    }
  }
}

export function withDevices<A, E, R>(win: Window, effect: Effect.Effect<A, E, R>) {
  return Effect.flatMap(Effect.serviceOption(Input.Devices), service =>
    Option.isSome(service) ? effect : Effect.provideService(effect, Input.Devices, live(win)))
}

export function attach<L extends Input.Layout, C>(
  canvas: HTMLCanvasElement, layout: L, profiles: Input.Profiles<L, C>, limit: number,
  reset: () => void, players = 1
) {
  return Effect.gen(function*() {
    const bus = Option.getOrElse(yield* Effect.serviceOption(Input.Devices), () => live(canvas.ownerDocument.defaultView!))
    return yield* Effect.acquireRelease(Effect.sync(() =>
      devices(canvas, Input.controllers(layout, profiles, { inputCapacity: limit, players }), reset, bus)
    ), handle => Effect.sync(handle.dispose))
  })
}

/** One set of listeners per surface. The active controller may change between ticks. */
export function devices<L extends Input.Layout, C>(
  canvas: HTMLCanvasElement, initial: Input.Controllers<L, C>, reset: () => void, bus: Input.Devices["Service"]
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

  const receiver: Input.Receiver = {
    key(code, down) { if (!inactive()) current.key(code, down) },
    pointer(event) { if (!inactive()) current.pointer(event) },
    wheel(x, y) { if (!inactive()) current.wheel(x, y) },
    poll(pads) { if (!inactive() && (current.devices.pads.size > 0)) current.poll(pads) },
    clear: pause
  }
  let gamepad = (current.devices.pads.size > 0)
  let detach = bus.listen(receiver, { gamepad })
  function updateDevices() {
    touchAction(current.devices.touch)
    if ((current.devices.pads.size > 0) === gamepad) return
    detach()
    gamepad = (current.devices.pads.size > 0)
    detach = bus.listen(receiver, { gamepad })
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
    select(profiles: Input.Profiles<L, C>) {
      current.select(profiles)
      updateDevices()
    },
    bind(next: Input.Controllers<L, C>) {
      clear()
      current = next
      current.clear()
      updateDevices()
    },
    suspend(value: boolean) {
      suspended = value
      pause()
    },
    sample: Effect.suspend<readonly Input.Frame<L, C>[], Closed | InputFull, never>(() => {
      if (signal.aborted) return Effect.fail(new Closed())
      try {
        return Effect.succeed(current.sample(inactive() || !(current.devices.pads.size > 0) ? [] : bus.gamepads()))
      } catch (error) {
        if (error instanceof InputFull) return Effect.fail(error)
        throw error
      }
    }),
    dispose() {
      detach()
      listeners.abort()
      clear()
      touchAction(false)
      if (addedTabIndex) canvas.removeAttribute("tabindex")
    }
  }
}
