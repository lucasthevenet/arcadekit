import type * as Input from "../Input.js"

/** The host shares gamepad observations. Keys and pointers come from `surface.ts`. */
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
