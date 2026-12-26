import { Browser } from "arcadekit/browser"
import { Effect } from "effect"
import { fade, LastLight } from "../game/game.ts"
import { Run, type Kind } from "../game/run.ts"
import { courses } from "../road/courses.ts"
import { alarm, bends, reach, strip } from "./map.ts"

const whole = new Intl.NumberFormat("en-US")
export const count = (n: number) => whole.format(n)
export const feet = (metres: number) => count(Math.round(metres * 3.281)) + " ft"

/** A short length in feet and inches. */
export function span(metres: number) {
  const inches = Math.round(metres * 39.37)
  return inches < 12 ? `${inches} in` : `${Math.floor(inches / 12)} ft ${inches % 12} in`
}

/** Minutes, seconds and what has fully passed of the next one, so a clock never shows a time it has not reached. */
export function clock(seconds: number, digits = 1) {
  const unit = 10 ** digits
  const parts = Math.floor(Math.max(0, seconds) * unit + 1e-6)
  const rest = String(parts % unit).padStart(digits, "0")
  return `${Math.floor(parts / unit / 60)}:${String(Math.floor(parts / unit) % 60).padStart(2, "0")}.${rest}`
}

interface Words {
  readonly title: string
  /** What to do about it, on a keyboard and on a glass when the two differ. */
  readonly help?: string
  readonly touch?: string
}
export const words: Readonly<Record<Kind, Words>> = {
  close: { title: "Near miss" },
  between: { title: "Threaded" },
  overtook: { title: "Ahead of Remy" },
  rocks: { title: "Rocks cleared" },
  works: { title: "Cones cleared" },
  bend: { title: "Too fast", help: "Hold Space before the bend", touch: "Hold the middle before the bend" },
  tuck: { title: "Tuck", help: "Hold W to fold down and pick up speed", touch: "Lift your thumbs to pick up speed" },
  slide: { title: "Slide", help: "Hold Space in a bend to slow down", touch: "Hold the middle in a bend to slow down" },
  wide: { title: "Carried wide", help: "Slide sooner, before the road turns" },
  cut: { title: "Cut too deep", help: "Leave some road on the inside" },
  edge: { title: "Off the road", help: "Keep the wheels on the asphalt" },
  front: { title: "Head-on", help: "Stay on your side of the yellow line" },
  back: { title: "Into the back of a car", help: "Slide to slow down, or go around it" },
  side: { title: "Into the side of a car", help: "Leave it more room when you pass" },
  rock: { title: "Hit a rock" },
  rider: { title: "Tangled with Remy" }
}

/** Where the rival is, in seconds of road. */
const standing = (gap: number) =>
  Math.abs(gap) < 0.05 ? "Remy beside you" : `Remy ${Math.abs(gap).toFixed(1)} s ${gap > 0 ? "ahead" : "behind"}`

/** The road seldom runs straight on for all it shows, so the strip needs less room than its reach. */
const top = reach.ahead - 14

/** The numbers over a ride. They keep to the corners, because the road needs the middle. */
export const hud = Browser.node(
  Run,
  Effect.fnUntraced(function* (h, { course: id, beginner, ...ridden }) {
    const m = yield* ridden.ride
    const { player, rival, run } = m
    const course = courses[id]
    const best = (yield* (yield* LastLight).records)[id]?.time
    const { mph, points, gap } = yield* ridden.dial
    const { road, alarms, finish, spot } = strip(course, player.s, player.v)
    const coming = bends(course.road).find(bend => bend.to > player.s)
    const hot = coming && coming.from - player.s < 2.5 * player.v && alarm(coming, player.v) !== "none"
    const worth = 10 * Math.round(run.points / 10)
    const dot = (at: { readonly s: number; readonly u: number }, name: string, r: number) => {
      const place = spot(at.s, at.u)
      if (!place) return null
      const [cx, cy] = [place[0].toFixed(1), place[1].toFixed(1)]
      return h.circle.key(name).attrs({ class: name.split("-")[0]!, cx, cy, r: String(r) })
    }

    return h.div.class("hud").children(
      h.div.class("times").children(
        h.strong(clock(m.time)),
        best === undefined ? null : h.span("best " + clock(best)),
        h.span(m.ticks < fade ? "" : standing(gap))
      ),
      h.svg
        .attrs({ class: "map", viewBox: `-60 ${-top} 120 ${top + reach.behind}`, "aria-hidden": "true" })
        .children(
          h.path.attrs({ class: "bed", d: road }),
          h.path.attrs({ class: "way", d: road }),
          ...alarms.map(({ key, level, path }) => h.path.key(key).attrs({ class: level, d: path })),
          finish && h.path.attrs({ class: "line", d: finish }),
          ...m.cars.map(car => dot(car, "car-" + car.id, 4.4)),
          dot(rival, "remy", 5.2),
          dot(player, "you", 6)
        ),
      h.div.class("tally").children(
        run.metres > 3 && run.since < 80
          ? h.div
              .class(run.since > 0 ? "run over" : "run")
              .children(h.span(feet(run.metres)), worth > 0 ? h.b("+" + count(worth)) : null)
          : null,
        points > 0
          ? h.div.class("points").children(h.span(count(points)), m.chain > 1 ? h.b("×" + m.chain) : null)
          : null,
        h.div.class(hot ? "speed hot" : "speed").children(h.strong(String(mph)), h.span("mph"))
      ),
      beginner && m.ticks < 600 && !player.fallen
        ? h.div.class("thumbs").attr("aria-hidden", "true").children(h.span("Left"), h.span("Slide"), h.span("Right"))
        : null
    )
  })
)
