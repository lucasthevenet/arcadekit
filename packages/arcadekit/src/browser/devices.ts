import type * as Input from "../Input.js"

/** The host shares gamepad observations. Keys and pointers come from `surface.ts`. */
export function live(win: Window): Input.Devices["Service"] {
  const readers = new Set<Input.Receiver>()
  let frame: number | undefined, timer: number | undefined
  function gamepads() {
    try {
      // A pad that does not say when it changed did so by now, which is right to the time between two looks.
      return (win.navigator?.getGamepads?.() ?? []).map(pad => pad === null || pad.timestamp ? pad
        : { connected: pad.connected, axes: pad.axes, buttons: pad.buttons, timestamp: win.performance.now() })
    } catch { return [] } // An embedded document can lack permission to access gamepads.
  }
  function rest() {
    win.clearInterval(timer)
    timer = undefined
  }
  function read() {
    const pads = gamepads()
    for (const reader of readers) reader.poll(pads)
    return pads
  }
  function poll() {
    // A gamepad tells nobody of a press, so it is read more often than the display draws, to know when that was. Browsers run
    // nothing more often than every 4 ms. What happens while the page is hidden is not for the game.
    if (!read().some(pad => pad?.connected)) rest()
    else timer ??= win.setInterval(() => { if (!win.document.hidden) read() }, 4)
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
          rest()
          win.cancelAnimationFrame(frame)
          frame = undefined
        }
      }
    }
  }
}
