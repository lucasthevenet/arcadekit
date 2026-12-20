import { Effect } from "effect"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Advance, flowers, height, home, Meadow, type Model, Pause, Reset, Select, sites, Sky, Weather, width } from "./ai.ts"
import { bee, meadow, paint } from "./meadow-art.ts"

const atHome = (m: Model) => Vec2.distance(m.bee.board.position, home) === 0

export const play = Effect.scoped(Effect.gen(function*() {
  const day = paint(width, height, c => meadow(c, false))
  const shower = paint(width, height, c => meadow(c, true))
  const wings = Array.from({ length: 16 }, (_, i) =>
    paint(124, 124, c => bee(c, !!(i & 4), (i % 4) / 3, !!(i & 8))))
  const rain = paint(12, 23, c => {
    c.strokeStyle = "#eefaffaa"
    c.lineWidth = 2.4
    c.beginPath()
    c.moveTo(9, 1)
    c.lineTo(2, 21)
    c.stroke()
  })
  const choices = ([0, 1, 2] as const).map(flower => new Select({ flower }))
  const screen = Canvas.scene(Meadow).make({
    size: [width * 2, height * 2],
    profiles: [{
      name: "Controls",
      onPress: {
        Space: new Pause(), KeyR: new Weather(), KeyN: new Advance(),
        Digit1: choices[0]!, Digit2: choices[1]!, Digit3: choices[2]!
      }
    }],
    view(h, m) {
      const board = m.bee.board
      const wet = Sky.matches(m.sky, "Wet")
      const time = m.paused ? m.time : m.time + h.alpha
      const nodes: Canvas.Node[] = []
      const sprite = (image: HTMLCanvasElement, x: number, y: number) => nodes.push(h.image(String(nodes.length), {
        image, x: x * 2 - image.width / 2, y: y * 2 - image.height / 2, width: image.width, height: image.height
      }))
      sprite(wet ? shower : day, width / 2, height / 2)
      const x = m.paused ? board.position.x : h.lerp(model => model.bee.board.position.x)
      const y = m.paused ? board.position.y : h.lerp(model => model.bee.board.position.y)
      const target = wet || board.nectar !== null ? home : sites[m.flower]!
      const d = Vec2.distance(board.position, target)
      for (let r = 57; r < d; r += 18) {
        const p = Vec2.lerp({ x, y }, target, r / d)
        nodes.push(h.circle(String(nodes.length), { x: p.x * 2, y: p.y * 2, radius: 6.5, fill: "#483243a8" }))
      }
      if (wet) {
        const count = m.sky.value === "Rain" ? 120 : 45
        for (let i = 0; i < count; i++) {
          const drop = (i * 179 + time * (10 + i % 5)) % (height + 40) - 20
          sprite(rain, (i * 113 + width - drop * 0.35) % width, drop)
        }
      } else {
        for (let i = 0; i < 34; i++) {
          nodes.push(h.circle(String(nodes.length), {
            x: 2 * ((i * 137 + time * 0.45) % width), y: 2 * (126 + i * 61 % 250 + 14 * Math.sin(i * 13 + time / 32)),
            radius: 3 + i % 4, fill: "#fff9bfc9"
          }))
        }
      }
      const flap = Math.round(1.5 + 1.5 * Math.cos(time * 0.9))
      const image = wings[flap + (board.left ? 4 : 0) + (board.nectar !== null ? 8 : 0)]!
      sprite(image, x, y + Math.sin(time / 7) * 4 + (m.bee.active === "Gather" ? 19 : 0))
      return nodes
    }
  })
  // Picking follows the canvas lifetime, even if the game keeps running.
  const pick = ({ canvas, send }: Browser.Surface<typeof Meadow.spec>) => Effect.gen(function*() {
    const listeners = new AbortController()
    const { signal } = listeners
    yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
    canvas.addEventListener("click", e => {
      const rect = canvas.getBoundingClientRect()
      const point = Vec2.make((e.clientX - rect.left) * width / rect.width, (e.clientY - rect.top) * height / rect.height)
      const choice = choices[flowers.findIndex(f => Vec2.distance(f, point) < 100)]
      if (choice) send(choice)
    }, { signal })
  })
  const Controls = Browser.scene(Meadow).make({
    view: (h, m) => {
      const { active, board } = m.bee
      const wet = Sky.matches(m.sky, "Wet")
      const task = active === "Shelter" ? atHome(m) ? "Waiting for sunshine" : "Flying to shelter"
        : active === "Gather" ? "Gathering nectar" : active === "Store" ? "Storing honey"
        : board.nectar !== null ? "Carrying nectar" : "Flying to flower " + (m.flower + 1)
      const branch = active === "Shelter" ? "shelter" : board.nectar !== null ? "deliver" : "forage"
      const sun = () => h.svg.class("sun").attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
        h.circle.attrs({ cx: "12", cy: "12", r: "4.5" }),
        h.path.attr("d", "M12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M20 4l-2 2M6 18l-2 2")
      )
      const rain = () => h.svg.class("rain").attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
        h.path.attr("d", "M6 15a4.5 4.5 0 1 1 .3-9 6 6 0 0 1 11 1.5A4 4 0 1 1 18 15ZM7 18l-1 3M13 18l-1 3M19 18l-1 3")
      )
      const icon = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
      return h.div.class("hud").children(
        h.header(h.h1("Pollen Patrol"),
          h.nav.attr("aria-label", "Game controls").children(
            h.button.attr("id", "weather").on("click", new Weather()).children(
              wet ? sun() : rain(), h.span.attr("id", "weatherLabel").children(wet ? "Clear sky" : "Make it rain")
            ),
            h.button.attr("id", "pause").on("click", new Pause()).children(
              h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" }).children(m.paused
                ? h.path.attrs({ d: "M5 3v14l12-7Z", fill: "currentColor" })
                : h.path.attrs({ d: "M6 4v12M14 4v12", "stroke-width": "4" })),
              h.span.attr("id", "pauseLabel").children(m.paused ? "Resume" : "Pause")
            ),
            h.button.class("icon").attrs({ id: "advance", title: "Advance one tick while paused", "aria-label": "Step one tick" })
              .disabled(!m.paused).on("click", new Advance()).children(icon("M5 5v14l10-7ZM19 4v16")),
            h.button.class("icon").attrs({ id: "reset", title: "Reset", "aria-label": "Reset" })
              .on("click", new Reset()).children(icon("M3 4v6h6 M3 10a9 9 0 1 1 2 8"))
          )
        ),
        h.viewport(screen, {
          label: "Choose a flower with 1, 2 or 3. R changes the weather. Space pauses and N advances one tick.",
          onMount: pick
        }),
        h.div.class("field").children(
          h.div.class("pill").attr("id", "skyBadge").children(wet ? rain() : sun(), h.span.attr("id", "sky").children(m.sky.value)),
          h.div.class("pill").attr("id", "jar").children(
            h.svg.attrs({ viewBox: "0 0 24 24", stroke: "#ad5717", "stroke-width": "1.5", "aria-hidden": "true" }).children(
              h.rect.attrs({ x: "4", y: "6", width: "16", height: "16", rx: "5", fill: "#ffb527" }),
              h.rect.attrs({ x: "4", y: "2", width: "16", height: "5", rx: "2", fill: "#e18027" }),
              h.path.attrs({ d: "M5 9h14v4q-3-4-5 1t-4-1-5 1", fill: "#fff1a0", stroke: "none" })
            ), "Honey ", h.span.attr("id", "honey").children(String(board.honey))
          ),
          ["Poppy", "Aster", "Marigold"].map((title, i) =>
            h.button.class("bloom").attrs({
              id: "flower" + i, "aria-label": "Flower " + (i + 1) + ", " + title,
              "aria-pressed": m.flower === i ? "true" : "false"
            }).style({ left: flowers[i]!.x * 100 / width + "%" }).on("click", choices[i]!)
              .children(h.i(String(i + 1)), h.span(title))
          )
        ),
        h.section(
          h.div.class("branches").children(h.h2("Bee priorities"),
            h.ol.children(["shelter", "deliver", "forage"].map((id, i) =>
              h.li.attr("id", id).class(id === branch && "active").children(h.i(String(i + 1)), id[0]!.toUpperCase() + id.slice(1))
            ))
          ),
          h.dl(
            h.div(h.dt("Current task"), h.dd.attrs({ id: "task", "aria-live": "polite" }).children(task)),
            h.div.attr("id", "time").children(h.dt("Task time"), h.dd(
              h.span.attr("id", "elapsed").children(String(m.bee.elapsed)), " ",
              h.span.attr("id", "unit").children(m.bee.elapsed === 1 ? "tick" : "ticks")
            ))
          )
        )
      )
    }
  })
  yield* BrowserHost.run(Controls, {}, document.getElementById("ui")!)
}))
