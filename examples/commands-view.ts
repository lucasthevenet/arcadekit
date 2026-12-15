import { Effect, Stream } from "effect"
import { Command, Subscription } from "arcadekit/commands"
import { forecast, Forecast, Live, routes, type Route } from "./commands.ts"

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
type Update = { route: Route; weather: string } | { pulse: number }
const program = Effect.scoped(Effect.gen(function*() {
  const radio = yield* Command.open<Update>(update => {
    if ("pulse" in update) output.value = "Radio · " + update.pulse
    else {
      heading.textContent = update.route
      report.textContent = update.weather
    }
  })
  const dispatch = Effect.runForkWith(yield* Effect.context<Forecast>())
  buttons.forEach((button, i) => {
    button.onclick = () => {
      const route = routes[i]!
      buttons.forEach(b => b.setAttribute("aria-pressed", String(button === b)))
      heading.textContent = route
      report.textContent = "Tuning…"
      dispatch(radio.run(forecast(route)))
    }
  })
  let pulse = 0
  const station = Subscription.make("station", Stream.tick(400).pipe(Stream.map(() => ({ pulse: ++pulse }))))
  function listen() {
    if (!feed.checked) output.value = "Radio off"
    dispatch(radio.subscriptions(feed.checked ? [station] : []))
  }
  feed.onchange = listen
  listen()
  buttons[1]!.click()
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    feed.onchange = null
    buttons.forEach(b => { b.onclick = null })
  }))
  yield* Effect.never
}))
const fiber = Effect.runFork(program.pipe(Effect.provide(Live)))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
