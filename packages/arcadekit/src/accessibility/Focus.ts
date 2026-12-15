import * as Effect from "effect/Effect"

export type Move = "left" | "right" | "up" | "down" | "first" | "last" | "activate"
const keys = new Map<string, Move>([["ArrowLeft", "left"], ["ArrowRight", "right"], ["ArrowUp", "up"],
  ["ArrowDown", "down"], ["Home", "first"], ["End", "last"]])
const buttons: readonly [number, Move][] = [[12, "up"], [13, "down"], [14, "left"], [15, "right"], [0, "activate"]]

/** Navigate native buttons. Tab stays under browser control. */
export function group(root: HTMLElement, options: { readonly columns?: number } = {}) {
  const columns = options.columns ?? 1
  if (!Number.isSafeInteger(columns) || columns < 1) throw new RangeError("Invalid focus grid")
  return Effect.acquireRelease(Effect.sync(() => {
    let closed = false, held = 0
    function move(action: Move) {
      if (closed) return false
      const items = Array.from(root.querySelectorAll("button"))
      const current = items.findIndex(item => item === root.ownerDocument.activeElement)
      const usable = (item: HTMLButtonElement) => !item.matches(":disabled,[aria-disabled=true]") &&
        !item.closest("[hidden],[inert],[aria-hidden=true]") && item.getClientRects().length > 0 &&
        root.ownerDocument.defaultView?.getComputedStyle(item).visibility !== "hidden"
      if (action === "activate") {
        if (current < 0 || !usable(items[current]!)) return false
        items[current]!.click()
        return true
      }
      const rtl = root.closest("[dir]")?.getAttribute("dir") === "rtl"
      const delta = action === "left" ? (rtl ? 1 : -1) : action === "right" ? (rtl ? -1 : 1)
        : action === "up" ? -columns : action === "down" ? columns : action === "first" ? 1 : -1
      let i = action === "first" || current < 0 && action !== "last" ? 0 : action === "last" ? items.length - 1 : current + delta
      for (; i >= 0 && i < items.length; i += delta) {
        if (usable(items[i]!)) { items[i]!.focus(); return true }
      }
      return false
    }
    function key(e: KeyboardEvent) {
      const action = keys.get(e.key)
      if (action && !e.defaultPrevented && !e.altKey && !e.metaKey && !e.ctrlKey &&
        (e.target as Element | null)?.tagName === "BUTTON" && move(action)) e.preventDefault()
    }
    function gamepad(pad: Pick<Gamepad, "buttons"> | null) {
      let next = 0
      for (const [i] of buttons) if (pad?.buttons[i]?.pressed) next |= 1 << i
      const pressed = next & ~held
      held = next
      for (const [i, action] of buttons) if (pressed & (1 << i)) return move(action)
      return false
    }
    root.addEventListener("keydown", key)
    return { move, gamepad, close() { closed = true; root.removeEventListener("keydown", key) } }
  }), group => Effect.sync(group.close)).pipe(Effect.map(({ move, gamepad }) => ({ move, gamepad })))
}
