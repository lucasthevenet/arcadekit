/** What the window of the inspector says while it has no game to show. */
import type { Dock } from "./dock.js"

export function notice(frame: Dock) {
  const { doc, el, main } = frame
  for (const part of main.querySelectorAll<HTMLElement>(".transport, nav, footer")) part.hidden = true
  el("status").textContent = "Waiting"
  el("status").className = "idle"
  const box = doc.createElement("div")
  const title = doc.createElement("strong")
  const hint = doc.createElement("p")
  box.className = "empty"
  box.setAttribute("role", "status")
  box.append(title, hint)
  el("content").replaceChildren(box)
  frame.start(() => {})
  return {
    frame,
    get title() { return title.textContent },
    say(why: string, next: string) {
      // The panel asks again and again, and a screen reader reads a text that is set as a new one.
      if (title.textContent !== why) title.textContent = why
      if (hint.textContent !== next) hint.textContent = next
    }
  }
}
