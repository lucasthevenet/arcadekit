import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { finish, gates, halfGap, lanes, period, Pilot, Rush, RushLogic, Toggle, Vehicle, VehicleLogic } from "./input.ts"

const colors = ["#ff937b", "#67e2c4"]
const ship = ["    w    ", "    x    ", "   xwx   ", "  xxwxx  ", " xx...xx ", "xxx...xxx", "x  xxx  x"]
const size = 480
const marker = 334

/** One lane's ship, drawn by the lane's own scene so that it moves between commits. */
export const LaneView = Canvas.scene(VehicleLogic).make({
  view(h) {
    const nodes: Canvas.Node[] = []
    const left = h.props.lane * size
    const color = colors[h.props.lane]!
    const x = left + (h.lerp(m => m.x) + 1) * size / 2
    const time = h.get(Rush).time
    const rect = (x: number, y: number, width: number, height: number, fill: string) =>
      nodes.push(h.rect(String(nodes.length), { x, y, width, height, fill }))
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
    return nodes
  }
})

export const screen = Canvas.scene(RushLogic).make({
  size: [2 * size, 408],
  view(h, model) {
    const nodes: Canvas.Node[] = []
    const rect = (x: number, y: number, width: number, height: number, fill: string) =>
      nodes.push(h.rect(String(nodes.length), { x, y, width, height, fill }))
    const time = h.lerp(m => m.time)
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
    void model
    // One child panel per lane, drawn by the lane's own scene with the same renderer.
    return [...nodes, ...h.seats.flatMap(({ player }) => h.children.cars(LaneView, { key: player }) ?? [])]
  }
})

export const Hud = Screen.scene(RushLogic).make({
  view: (h, m) => {
    const cars = [...h.all(Vehicle).values()].sort((a, b) => a.lane - b.lane)
    const scores = lanes.map((_, lane) => cars[lane]?.score ?? 0)
    const toggle = m.running ? "Pause" : m.time === finish ? "Play again" : m.time ? "Resume" : "Start run"
    const status = m.time === finish
      ? scores[0] === scores[1] ? "Tie game" : scores[0]! > scores[1]! ? "Coral wins" : "Mint wins"
      : m.running ? "Gate " + (1 + Math.floor(m.time / period)) + " / " + gates.length
      : m.time ? "Paused" : gates.length + " gates"
    const score = (lane: number, name: string) =>
      h.article(h.strong.attr("id", lanes[lane]!).children(String(scores[lane]).padStart(2, "0")), " " + name)
    return h.div.class("hud").children(
      h.header(
        h.h1("Gate ", h.em("Rush")),
        h.button.attrs({ id: "toggle", type: "button" }).on("click", new Toggle()).children(toggle)
      ),
      h.section(
        score(0, "Coral"),
        h.div.attrs({ id: "status", "aria-live": "polite" }).children(status),
        score(1, "Mint")
      ),
      h.div.class("track").children(h.div.attr("id", "progress").style({ width: (100 * m.time / finish) + "%" })),
      h.viewport(screen, {
        label: "Gate Rush. Coral on the left, Mint on the right. Steer through the glowing gaps."
      })
    )
  }
})

class Swap extends Message.make("Swap") {}
class Rebinding extends Message.make("Rebinding") {}

const letters = Actions.keys("KeyA", "KeyD")
const arrows = Actions.keys("ArrowLeft", "ArrowRight")

/**
 * The machine this game runs on: the two seats' bindings and the run they watch. Rebinding is a scene of its own,
 * so the page sends it messages like any other.
 */
export const Console_ = Scene.local({ name: "Console", messages: [Swap, Rebinding] })

export const ConsoleLogic = Console_.logic({
  uses: [Actions.Bindings],
  // Seat n plays roster slot n, so two seats on this machine are two lanes in the race.
  children: () => ({ rush: Session.local(RushLogic, { seats: lanes.length }) }),
  update: {
    // One click hands each seat the other one's keys, which is two bindings and no new API.
    Swap: $ => {
      const held = $.get(Actions.Bindings).sources(0, Pilot.move)
      const swapped = held.some(source => source._tag === "Keys" && source.positive === "ArrowRight")
      const [first, second] = swapped ? [letters, arrows] : [arrows, letters]
      return $
        .send(Actions.Bindings, new Actions.Rebind({ seat: 0, binding: Actions.bind(Pilot.move, first!) }))
        .send(Actions.Bindings, new Actions.Rebind({ seat: 1, binding: Actions.bind(Pilot.move, second!) }))
    },
    // Seat 0 goes mute until its player presses something, and that becomes the key that starts the run.
    Rebinding: $ => $.send(Actions.Bindings, new Actions.Listen({ seat: 0, action: Pilot.toggle.id }))
  }
})

export const ConsoleView = Screen.scene(ConsoleLogic).make({
  view: h => {
    const { label, listening } = h.get(Actions.Bindings)
    return h.div.class("console").children(
      h.children.rush(Hud),
      h.aside(
        h.span(h.kbd.attr("id", "left").children(label(0, Pilot.move)), " Coral"),
        h.button.attrs({ id: "swap", type: "button" }).on("click", new Swap()).children("Swap keys"),
        h.span(
          h.button.attrs({ id: "start", type: "button", class: "keys", "aria-label": "Change the start key" })
            .on("click", new Rebinding())
            .children(listening === null ? label(0, Pilot.toggle) : "Press a key"),
          " Start / pause"
        ),
        h.span(h.kbd.attr("id", "right").children(label(1, Pilot.move)), " Mint")
      )
    )
  }
})

export const play = (element: HTMLElement) =>
  Screen.run(ConsoleView, element, { seats: 2, actions: [Pilot], pads: { 0: 0, 1: 1 } }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provide(Actions.layerBindings({ key: "gate-rush" }), KeyValueStore.layerMemory))
  )
