import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { finish, GateRush, gates, halfGap, lanes, period, Pilot, Run, Rush, Vehicle, Arrows, Letters, RunKeys, RunPad } from "./input.ts"

const colors = ["#ff937b", "#67e2c4"]
const ship = ["    w    ", "    x    ", "   xwx   ", "  xxwxx  ", " xx...xx ", "xxx...xxx", "x  xxx  x"]
const size = 480
const marker = 334

const brush = (ctx: CanvasRenderingContext2D) => (x: number, y: number, width: number, height: number, fill: string) => {
  ctx.fillStyle = fill
  ctx.fillRect(x, y, width, height)
}

class TrackView extends Node.Service<TrackView>()("TrackView", {
  make: (race: Node.Observed<typeof Rush>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const time = yield* Node.between(race.time)
    return h.paint("track", ctx => {
      const rect = brush(ctx)
      for (const [index] of lanes.entries()) {
        const left = index * size
        const color = colors[index]!
        const at = (x: number) => left + (x + 1) * size / 2
        rect(left, 0, size, 408, "#101a30")
        for (let i = 1; i < 10; i++) rect(left + i * 48, 0, 1, 408, "#1c2841")
        for (let y = time * 2 % 48; y < 408; y += 48) rect(left, y, size, 1, "#1c2841")
        for (const x of [left, left + size - 8]) {
          rect(x, 0, 8, 408, "#22314b")
          for (let y = time * 3 % 48 - 48; y < 408; y += 48) rect(x, y, 8, 20, color + "80")
        }
        for (let i = 0; i < gates.length; i++) {
          const y = marker + (time / period - i - 1) * 218
          if (y < -24 || y > 424) continue
          const a = at(gates[i]! - halfGap)
          const b = at(gates[i]! + halfGap)
          rect(left + 8, y - 4, a - left - 8, 8, "#394863")
          rect(b, y - 4, left + size - b - 8, 8, "#394863")
          rect(a, y - 10, b - a, 20, color + "19")
          for (const x of [a, b]) {
            rect(x - 6, y - 13, 12, 26, color)
            rect(x - 3, y - 9, 6, 5, "#f4f9ff")
          }
          for (let x = a + 12; x < b - 8; x += 12) rect(x, y, 6, 2, color)
        }
      }
    })
  }))
}) {}

/** A finger or a mouse that is down on a lane steers it, as far as it is from the middle. */
class Wheel extends Node.Service<Wheel>()("Wheel", {
  make: ({ lane }: { readonly lane: number }) => Effect.asVoid(UI.control({
    role: "image", label: `Steer ${lanes[lane]}`, hold: Pilot.Move,
    size: { width: size, height: 408 }, align: { x: "start", y: "start" }, margin: { left: lane * size }
  }))
}) {}

/** One lane's ship, in front of the track. It is in the branch of its player, and so is the wheel. */
class ShipView extends Node.Service<ShipView>()("ShipView", {
  make: (car: Node.Observed<typeof Vehicle>) => Effect.andThen(Wheel.add("Wheel", { lane: car.lane }), Canvas.paint(Effect.fnUntraced(function*(h) {
    const left = car.lane * size
    const color = colors[car.lane]!
    const x = left + ((yield* Node.between(car.x)) + 1) * size / 2
    const time = yield* car.time
    return h.paint("ship", ctx => {
      const rect = brush(ctx)
      rect(left + 8, marker, size - 16, 1, color + "66")
      rect(x - 18, marker + 6, 36, 70, color + "12")
      rect(x - 9, marker + 6, 18, 54, color + "38")
      rect(x - 4, marker + 13, 8, time % 6 < 3 ? 18 : 27, color)
      for (const [row, line] of ship.entries()) {
        for (const [col, pixel] of [...line].entries()) {
          if (pixel !== " ") {
            rect(x + col * 5 - 22, marker + 5 * row - 18, 5, 5,
              pixel === "x" ? color : pixel === "w" ? "#fff" : "#151e34")
          }
        }
      }
    })
  })))
}) {}

const Hud = Browser.node(Rush, Effect.fnUntraced(function*(h, race) {
  const time = yield* race.time, running = yield* race.running
  const [coral = 0, mint = 0] = yield* race.scores
  const toggle = running ? "Pause" : time === finish ? "Play again" : time ? "Resume" : "Start run"
  const status = time === finish
    ? coral === mint ? "Tie game" : coral > mint ? "Coral wins" : "Mint wins"
    : running ? "Gate " + (1 + Math.floor(time / period)) + " / " + gates.length
    : time ? "Paused" : gates.length + " gates"
  const score = (id: typeof lanes[number], points: number, name: string) =>
    h.article(h.strong.attr("id", id).children(String(points).padStart(2, "0")), " " + name)
  return h.div.class("hud").children(
    h.header(
      h.h1("Gate ", h.em("Rush")),
      h.button.attrs({ id: "toggle", type: "button" }).on("click", Run.Toggle).children(toggle)
    ),
    h.section(
      score("coral", coral, "Coral"),
      h.div.attrs({ id: "status", "aria-live": "polite" }).children(status),
      score("mint", mint, "Mint")
    ),
    h.div.class("track").children(h.div.attr("id", "progress").style({ width: (100 * time / finish) + "%" }))
  )
}))

/** The machine this game runs on: the run its two seats play, and what each seat plays it with. */
class Cabinet extends Node.Service<Cabinet>()("Cabinet", {
  make: Effect.fnUntraced(function*() {
    // Seat n plays roster slot n, so two seats on this machine are two lanes in the race.
    const match = yield* Session.add("Rush", GateRush)
    const swapped = yield* Node.state(false)
    const coral = yield* Seat.of(Seat.first).bindings, mint = yield* Seat.of(Seat.Id.make(1)).bindings
    yield* Node.follow(Rush, TrackView, { in: match })
    yield* Node.follow(Vehicle, ShipView, { in: match })
    return {
      match, coral, mint,
      /** One click hands each seat the table of the other one, as a preset. */
      swap: Effect.gen(function*() {
        yield* swapped.update(on => !on)
        const [first, second] = (yield* swapped.get) ? [Arrows, Letters] : [Letters, Arrows]
        yield* coral.use(first)
        yield* mint.use(second)
      }),
      /** Seat 0 goes mute until its player presses a key, which starts the run from then on. The gamepad starts it as before. */
      change: Effect.flatMap(coral.slots(Run.Toggle), ([first]) => first ? coral.listen(first) : Effect.void)
    }
  })
}) {}

const screen = Browser.surface(Cabinet, { size: [2 * size, 408] })

const CabinetView = Browser.node(Cabinet, Effect.fnUntraced(function*(h, { match, coral, mint, swap, change }) {
  const [start] = yield* coral.slots(Run.Toggle)
  return h.div.class("console").children(
    h.session(match, Hud),
    h.viewport(screen, {
      label: "Gate Rush. Coral on the left, Mint on the right. Steer through the glowing gaps."
    }),
    h.aside(
      h.span(h.kbd.attr("id", "left").children(yield* coral.label(Pilot.Move)), " Coral"),
      h.button.attrs({ id: "swap", type: "button" }).on("click", swap).children("Swap keys"),
      h.span(
        h.button.attrs({ id: "start", type: "button", class: "keys", "aria-label": "Change the start key" })
          .on("click", change)
          .children(start?.listening ? "Press a key" : start?.label ?? "None"),
        " Start / pause"
      ),
      h.span(h.kbd.attr("id", "right").children(yield* mint.label(Pilot.Move)), " Mint")
    )
  )
}))

export const play = (element: HTMLElement) =>
  Browser.run(CabinetView, element).pipe(
    Effect.scoped,
    Effect.provide([
      Canvas.layer, Layer.provide(Input.layerStore({ key: "gate-rush" }), KeyValueStore.layerMemory),
      Input.layerSeats([{ controls: [Letters, RunKeys], pad: 0 }, { controls: [Arrows, RunPad], pad: 1 }])
    ])
  )
