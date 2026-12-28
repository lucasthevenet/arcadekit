/**
 * The window of the inspector: an iframe in a corner of the page, minimized to its launcher or open. The page's styles,
 * fonts and scripts cannot reach what is in it.
 */
import type { Options } from "./DevTools.js"
import { frame as markup } from "./shell.js"
import { styles } from "./styles.js"

export type Dock = ReturnType<typeof dock>

/** Add the window to a document. It is empty until `start`. */
export function dock(owner: Document, options: Pick<Options, "open" | "position">) {
  const host = owner.createElement("iframe")
  host.title = "Arcadekit inspector"
  host.dataset.arcadekitInspector = ""
  host.style.cssText = "position:fixed;z-index:2147483647;border:0;margin:0;padding:0;color-scheme:normal;" +
    "box-shadow:0 12px 48px #03081350,0 2px 8px #03081338;"
  owner.body.append(host)
  const doc = host.contentDocument!
  const style = doc.createElement("style")
  style.textContent = styles
  doc.head.append(style)
  doc.body.innerHTML = markup
  const el = (id: string) => doc.getElementById(id)!
  const main = doc.querySelector("main")!
  const corner = el("position")
  const corners = el("corners")
  const choices = [...corners.querySelectorAll("button")]
  let opened = options.open ?? false
  let selected = options.position ?? "BottomRight"
  let shown: (open: boolean) => void = () => {}

  function place() {
    for (const choice of choices) {
      const pressed = choice.value === selected
      choice.setAttribute("aria-pressed", String(pressed))
      choice.autofocus = pressed
    }
    const top = selected.startsWith("Top")
    const left = selected.endsWith("Left")
    const box = host.style
    box.top = top ? "12px" : "auto"
    box.bottom = top ? "auto" : "12px"
    box.left = left ? "12px" : "auto"
    box.right = left ? "auto" : "12px"
    box.width = main.hidden ? "108px" : "min(468px, 100vw - 24px)"
    box.height = main.hidden ? "40px" : "min(630px, 100dvh - 24px)"
    box.borderRadius = main.hidden ? "20px" : "14px"
  }

  function show(open: boolean) {
    opened = open
    if (!open) corners.hidePopover()
    main.hidden = !open
    el("launcher").hidden = open
    // A minimized window would keep the keys from the game.
    if (!open) host.blur()
    place()
    shown(open)
  }

  el("launcher").onclick = () => {
    show(true)
    el("pause").focus()
  }
  el("close").onclick = () => show(false)
  // The browser dismisses an outside click inside the iframe. Dismiss on a return to the game too.
  doc.defaultView!.onblur = () => corners.hidePopover()
  corners.addEventListener("focusout", event => {
    const next = event.relatedTarget as Node | null
    if (next && next !== corner && !corners.contains(next)) corners.hidePopover()
  })
  for (const [index, choice] of choices.entries()) {
    choice.onclick = () => {
      selected = choice.value as typeof selected
      corners.hidePopover()
      place()
    }
    choice.onkeydown = event => {
      const row = index < 2 ? 0 : 2
      const col = index % 2
      const target = event.key === "ArrowLeft" ? row : event.key === "ArrowRight" ? row + 1 :
        event.key === "ArrowUp" ? col : event.key === "ArrowDown" ? col + 2 : undefined
      if (target === undefined) return
      event.preventDefault()
      choices[target]!.focus()
    }
  }
  doc.onkeydown = event => {
    if (!main.hidden && event.key === "Escape" && !corners.matches(":popover-open")) show(false)
  }
  return {
    /** The document of the page, and the one in the window. */
    owner, doc, main, el, show,
    /** Fill the window anew. The listener hears whether it is open now, and each time it opens or minimizes. */
    start(listener: (open: boolean) => void) {
      shown = listener
      show(opened)
    },
    remove: () => host.remove()
  }
}
