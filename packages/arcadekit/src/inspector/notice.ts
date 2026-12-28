/** What the window of the inspector says while it has no game to show. Of the controls, only the picker is left. */
import type { Dock } from "./dock.js"

export function notice(dock: Dock, title: string, hint: string) {
  const { doc, el, main } = dock
  main.classList.add("bare")
  el("status").textContent = "Waiting"
  el("status").className = "idle"
  const box = doc.createElement("div")
  const heading = doc.createElement("strong")
  const text = doc.createElement("p")
  box.className = "empty"
  box.setAttribute("role", "status")
  heading.textContent = title
  text.textContent = hint
  box.append(heading, text)
  el("content").replaceChildren(box)
  dock.start(() => {})
}
