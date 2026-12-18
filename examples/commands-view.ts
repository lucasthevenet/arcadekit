import { Effect, Stream } from "effect"
import { Session } from "arcadekit"
import { Listen, Live, Radio, routes, Tune } from "./commands.ts"

const trees = document.querySelector("#trees")!
for (let i = 0; i < 60; i++) {
  const x = i < 30 ? i * 9 : 585 + (i - 30) * 8, y = 120 + Math.sin(i * 34) * 34 + (i < 30 ? x : 800 - x) * .47
  const fir = document.createElementNS("http://www.w3.org/2000/svg", "path")
  fir.setAttribute("d", `M${x} ${y}l-19 58h9l-19 41h20v90h18v-90h20l-19-41h9z`)
  trees.append(fir)
}
const buttons = Array.from(document.querySelectorAll("button"))
const heading = document.querySelector("strong")!
const report = document.querySelector("span")!
const output = document.querySelector("output")!
const feed = document.querySelector("input")!
const program = Effect.scoped(Effect.gen(function*() {
  const radio = yield* Session.start(Radio, {})
  const send = (action: Tune | Listen) => Effect.runFork(radio.send(action))
  buttons.forEach((button, i) => {
    button.onclick = () => { send(new Tune({ route: routes[i]! })) }
  })
  feed.onchange = () => { send(new Listen({ enabled: feed.checked })) }
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    feed.onchange = null
    buttons.forEach(b => { b.onclick = null })
  }))
  yield* radio.send(new Tune({ route: "Ridge" }))
  yield* Stream.runForEach(radio.changes(s => s.model), model => Effect.sync(() => {
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(routes[i] === model.route)))
    heading.textContent = model.route
    report.textContent = model.weather
    output.value = model.listening ? "Radio · " + model.pulse : "Radio off"
  }))
}))
const fiber = Effect.runFork(program.pipe(Effect.provide(Live)))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
