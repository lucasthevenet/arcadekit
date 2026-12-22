import { Effect, Schema } from "effect"
import { Session } from "arcadekit"
import {
  Answer, context, Ferry, FerryLogic, lamps, Log, QuestBlocked, Radio, RadioBlocked, Restart, route, Signal, signals,
  WaitForOrders, WrongSignal, type Lamp
} from "./dialogue.ts"

/**
 * The harbor is hand-drawn SVG in the page, so this page hosts the session itself rather than placing a view: it
 * submits the keeper's turns as player messages and reads the scene back through its contract.
 */
const game = Session.run(Session.local(FerryLogic), {})
// Each turn is one simulation tick. The boat's motion and water are presentation only.
const refused = Schema.is(Schema.Union([RadioBlocked, QuestBlocked, WrongSignal, WaitForOrders]))
const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const play = (message: Answer | Signal | Restart) => {
  game.send("0", Ferry.name, message)
  Effect.runSync(game.tick())
  const reason = game.drain().map(fact => fact.body).find(refused)
  if (reason) {
    el("hint").textContent = reason._tag === "WrongSignal" ?
      "Try buoy " + reason.expected + " next. Follow the chart from left to right." :
      "Check the captain’s latest instructions."
    return
  }
  render()
  if (message._tag === "Signal") {
    const lamp = button(message.lamp)
    lamp.getAnimations().forEach(a => a.cancel())
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      lamp.animate([{ filter: "brightness(1.9)" }, { filter: "brightness(1)" }], 440)
    }
  }
}
const reset = () => play(new Restart())
function addChoice(id: string, text: string, enabled: boolean, message: () => void) {
  const choice = document.createElement("button")
  choice.id = id
  choice.disabled = !enabled
  choice.textContent = text
  choice.onclick = message
  el("answers").append(choice)
}
function render() {
  const m = game.model(Ferry)
  if (m === undefined) return
  const view = Radio.view(m.radio, context(m))
  const beacons = Log.view(m.log, "Beacons")
  const active = beacons.status === "Active"
  const path = route(m)
  const count = signals(m)
  const guiding = Log.status(m.log, "Crossing") === "Active"
  const lit = new Set(beacons.objectives.filter(o => o.current > 0).map(o => o.id))
  el("scene").dataset.node = view.node
  el("line").textContent = view.text
  el("badges").textContent = String(m.badges)
  el("role").textContent = view.ended ? "Journey complete" : "Ferry captain"
  el("status").hidden = !["lights", "cove", "village"].includes(view.node)
  el("task").textContent = path ? (guiding ? "Signal the route" : "Channel clear") :
    active ? "Light the buoys" : "All lanterns lit"
  const chart = el("chart")
  chart.replaceChildren()
  for (const [i, id] of (path ?? lamps).entries()) {
    if (i && path) chart.append("→")
    const mark = document.createElement("span")
    const done = path ? count > i : lit.has(id)
    mark.textContent = id
    mark.className = done ? "done" : path && i === count ? "current" : ""
    mark.setAttribute("aria-label", id + (done ? " complete" : " pending"))
    chart.append(mark)
  }
  for (const id of lamps) {
    const b = button(id)
    b.classList.toggle("lit", lit.has(id))
    b.disabled = !(active && !lit.has(id) || guiding)
    b.setAttribute("aria-label", "Buoy " + id + (lit.has(id) ? ", lit" : ", dark"))
  }
  const ship = document.getElementById("ship")!
  const village = view.node === "village" || view.node === "villageEnd"
  const offset = view.ended ? 206 : count * 48
  const x = 535 + (village ? -offset : offset)
  ship.style.transform = "translate(" + x + "px, " + (view.ended ? 231 : 238 + count * 3) + "px)"
  const answers = el("answers")
  const hadFocus = answers.contains(document.activeElement)
  answers.replaceChildren()
  for (const { reply, text, enabled } of view.choices) {
    addChoice(reply.choice, text, enabled, () => play(new Answer({ reply })))
  }
  const next = view.next
  if (next) addChoice("next", "Back to the captain", true, () => play(new Answer({ reply: next })))
  if (view.ended) addChoice("again", "Play again", true, reset)
  if (hadFocus) (answers.querySelector<HTMLButtonElement>(":enabled") ?? document.querySelector<HTMLButtonElement>(".lamp:enabled"))?.focus({ preventScroll: true })
  el("hint").textContent = view.ended ? "Two badges earned. Try the other route for a different ending." :
    active ? "Tap the unlit buoys in any order." : guiding ? "Next signal · " + path![count] :
    view.node === "chart" ? "Your choice changes the route and the ending." :
    view.node === "lights" ? "Ring the bell to earn your first badge." :
    path ? "Bring the ferry in to earn your second badge." : "Choose a reply to continue."
}

for (const id of lamps) button(id).onclick = () => play(new Signal({ lamp: id }))
button("reset").onclick = reset
window.addEventListener("keydown", e => {
  if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return
  if (e.code === "KeyR") return reset()
  if (e.code === "Digit1" || e.code === "Digit2") {
    el("answers").querySelectorAll("button")[e.code === "Digit1" ? 0 : 1]?.click()
  }
  const key = e.code.slice(3) as Lamp
  if (e.code.startsWith("Key") && lamps.includes(key)) button(key).click()
})
render()
