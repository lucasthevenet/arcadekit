import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import {
  type Bee, Controls, flowers, height, home, Meadow, MeadowGame, sites, Sky, width
} from "./ai.ts"
import { bee, meadow, paint } from "./meadow-art.ts"

// The sprites are offscreen canvases with two pixels to a unit, built once when the page loads this module.
const day = paint(width, height, c => meadow(c, false)), shower = paint(width, height, c => meadow(c, true))
const wings = Array.from({ length: 16 }, (_, i) => paint(124, 124, c => bee(c, !!(i & 4), (i % 4) / 3, !!(i & 8))))
const drop = paint(12, 23, c => {
  c.strokeStyle = "#eefaffaa"
  c.lineWidth = 2.4
  c.beginPath()
  c.moveTo(9, 1)
  c.lineTo(2, 21)
  c.stroke()
})

/** The meadow and its weather, with the bee and the way that is left to where it is going. */
class MeadowView extends Node.Service<MeadowView>()("MeadowView", {
  make: (meadow: Node.Observed<typeof Meadow>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const { active, board } = yield* meadow.bee, sky = yield* meadow.sky, wet = Sky.matches(sky, "Wet")
    // Both stand still while the game is paused.
    const time = yield* Node.between(meadow.time)
    const at = yield* Node.between(Effect.map(meadow.bee, ({ board }) => board.position), Vec2.lerp)
    const target = wet || board.nectar !== null ? home : sites[yield* meadow.flower]!
    return h.paint("meadow", ctx => {
      const sprite = (image: HTMLCanvasElement, x: number, y: number) =>
        ctx.drawImage(image, x - image.width / 4, y - image.height / 4, image.width / 2, image.height / 2)
      const dot = (x: number, y: number, radius: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, 2 * Math.PI)
        ctx.fill()
      }
      sprite(wet ? shower : day, width / 2, height / 2)
      const d = Vec2.distance(at, target)
      for (let r = 57; r < d; r += 18) {
        const p = Vec2.lerp(at, target, r / d)
        dot(p.x, p.y, 3.25, "#483243a8")
      }
      if (wet) {
        const count = sky.value === "Rain" ? 120 : 45
        for (let i = 0; i < count; i++) {
          const fallen = (i * 179 + time * (10 + i % 5)) % (height + 40) - 20
          sprite(drop, (i * 113 + width - fallen * 0.35) % width, fallen)
        }
      } else {
        for (let i = 0; i < 34; i++) {
          dot((i * 137 + time * 0.45) % width, 126 + i * 61 % 250 + 14 * Math.sin(i * 13 + time / 32),
            (3 + i % 4) / 2, "#fff9bfc9")
        }
      }
      const flap = Math.round(1.5 + 1.5 * Math.cos(time * 0.9))
      sprite(wings[flap + (board.left ? 4 : 0) + (board.nectar !== null ? 8 : 0)]!,
        at.x, at.y + Math.sin(time / 7) * 4 + (active === "Gather" ? 19 : 0))
    })
  }))
}) {}

/** The page has one meadow. */
class PatrolPage extends Node.Service<PatrolPage>()("Patrol", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Meadow", Session.local(MeadowGame))
    yield* Node.follow(Meadow, MeadowView, { in: match })
    return { match }
  })
}) {}
const screen = Browser.surface(PatrolPage, { size: [width, height] })

const icon = (h: Browser.HtmlHelper, d: string) =>
  h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
const sun = (h: Browser.HtmlHelper) => h.svg.class("sun").attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
  h.circle.attrs({ cx: "12", cy: "12", r: "4.5" }),
  h.path.attr("d", "M12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M20 4l-2 2M6 18l-2 2")
)
const rain = (h: Browser.HtmlHelper) => h.svg.class("rain").attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
  h.path.attr("d", "M6 15a4.5 4.5 0 1 1 .3-9 6 6 0 0 1 11 1.5A4 4 0 1 1 18 15ZM7 18l-1 3M13 18l-1 3M19 18l-1 3")
)

const Toolbar = Browser.node(Meadow, Effect.fnUntraced(function*(h, meadow) {
  const wet = Sky.matches(yield* meadow.sky, "Wet"), paused = yield* meadow.paused
  return h.header(h.h1("Pollen Patrol"),
    h.nav.attr("aria-label", "Game controls").children(
      h.button.attr("id", "weather").on("click", Controls.Weather).children(
        wet ? sun(h) : rain(h), h.span.attr("id", "weatherLabel").children(wet ? "Clear sky" : "Make it rain")
      ),
      h.button.attr("id", "pause").on("click", Controls.Pause).children(
        h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" }).children(paused
          ? h.path.attrs({ d: "M5 3v14l12-7Z", fill: "currentColor" })
          : h.path.attrs({ d: "M6 4v12M14 4v12", "stroke-width": "4" })),
        h.span.attr("id", "pauseLabel").children(paused ? "Resume" : "Pause")
      ),
      h.button.class("icon").attrs({ id: "advance", title: "Advance one tick while paused", "aria-label": "Step one tick" })
        .disabled(!paused).on("click", Controls.Advance).children(icon(h, "M5 5v14l10-7ZM19 4v16")),
      h.button.class("icon").attrs({ id: "reset", title: "Reset", "aria-label": "Reset" })
        .on("click", Controls.Reset).children(icon(h, "M3 4v6h6 M3 10a9 9 0 1 1 2 8"))
    )
  )
}))

const choices = ([0, 1, 2] as const).map(flower => Controls.Select({ flower }))
/** What lies over the meadow: its weather, its honey and a button for each flower. */
const Field = Browser.node(Meadow, Effect.fnUntraced(function*(h, meadow) {
  const sky = yield* meadow.sky, wet = Sky.matches(sky, "Wet")
  const { board } = yield* meadow.bee, flower = yield* meadow.flower
  return h.div.class("field").children(
    h.div.class("pill").attr("id", "skyBadge").children(wet ? rain(h) : sun(h), h.span.attr("id", "sky").children(sky.value)),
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
        "aria-pressed": flower === i ? "true" : "false"
      }).style({ left: flowers[i]!.x * 100 / width + "%" }).on("click", choices[i]!)
        .children(h.i(String(i + 1)), h.span(title))
    )
  )
}))

const atHome = ({ board }: typeof Bee.schema.Type) => Vec2.distance(board.position, home) === 0
const Priorities = Browser.node(Meadow, Effect.fnUntraced(function*(h, meadow) {
  const bee = yield* meadow.bee, { active, board, elapsed } = bee
  const task = active === "Shelter" ? atHome(bee) ? "Waiting for sunshine" : "Flying to shelter"
    : active === "Gather" ? "Gathering nectar" : active === "Store" ? "Storing honey"
    : board.nectar !== null ? "Carrying nectar" : "Flying to flower " + ((yield* meadow.flower) + 1)
  const branch = active === "Shelter" ? "shelter" : board.nectar !== null ? "deliver" : "forage"
  return h.section(
    h.div.class("branches").children(h.h2("Bee priorities"),
      h.ol.children(["shelter", "deliver", "forage"].map((id, i) =>
        h.li.attr("id", id).class(id === branch && "active").children(h.i(String(i + 1)), id[0]!.toUpperCase() + id.slice(1))
      ))
    ),
    h.dl(
      h.div(h.dt("Current task"), h.dd.attrs({ id: "task", "aria-live": "polite" }).children(task)),
      h.div.attr("id", "time").children(h.dt("Task time"), h.dd(
        h.span.attr("id", "elapsed").children(String(elapsed)), " ",
        h.span.attr("id", "unit").children(elapsed === 1 ? "tick" : "ticks")
      ))
    )
  )
}))

const Patrol = Browser.node(PatrolPage, (h, { match }) => h.div.class("hud").children(
  h.session(match, Toolbar),
  h.viewport(screen, {
    label: "Choose a flower with 1, 2 or 3. R changes the weather. Space pauses and N advances one tick."
  }),
  h.session(match, Field),
  h.session(match, Priorities)
))

export const play = (element: HTMLElement) => Browser.run(Patrol, element, { actions: [Controls] }).pipe(
  Effect.scoped,
  Effect.provide([
    Canvas.configure({ pixelRatio: 2 }).layer,
    Layer.provide(Input.layerBindings({ key: "ai" }), KeyValueStore.layerMemory)
  ])
)
