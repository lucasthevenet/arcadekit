import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Bell, BellWalk, BellWalkGame, Hike, Hiker, pin } from "./constraints.ts"

const Page = Input.actions("Trail", { Restart: Input.button([Input.key("KeyR")]) })

class Walk extends Node.Service<Walk>()("Walk", {
  make: () => Effect.map(Session.add("Match", Session.local(BellWalkGame)), match => ({ match }))
}) {}

/** A new walk is a new session of the same mountain. */
class Trail extends Node.Service<Trail>()("Trail", {
  make: Effect.fnUntraced(function*() {
    const walks = yield* Node.group("Walks", Walk)
    yield* walks.spawn()
    yield* Node.connect(Seat.anyone.pressed(Page.Restart), () => Effect.andThen(walks.free(), walks.spawn()))
  })
}) {}

const BellView = Browser.node(Bell, (h, { pose }) => Effect.map(pose, ({ angle }) =>
  h.g.attrs({
    id: "bell", transform: `rotate(${-angle * 180 / Math.PI} ${100 * pin.x} ${410 - 100 * pin.y})`
  }).children(h.use.attr("href", "#brass"))))

const HikerView = Browser.node(Hiker, Effect.fnUntraced(function*(h, hiker) {
  const { x, y } = yield* hiker.pose, way = yield* hiker.way
  return h.g.attrs({
    id: "hero", stroke: "#381e35", "stroke-width": "5", "stroke-linejoin": "round",
    transform: `translate(${100 * x} ${410 - 100 * y}) scale(${way < 0 ? -1 : 1} 1)`
  }).class(way !== 0 && h.tick % 20 < 10 && "stride").children(
    h.rect.class("shoe").attrs({ x: "-18", y: "25", width: "14", height: "17", rx: "5", fill: "#cb7041" }),
    h.use.attr("href", "#hiker")
  )
}))

const arrow = { "-1": "←", "1": "→" }
const BellWalkView = Browser.node(BellWalk, (h, walk) => Effect.map(walk.rings, rings => {
  const hold = (id: string, by: -1 | 1, label: string) =>
    h.button.attrs({ id, "aria-label": label })
      .on("pointerdown", Hike.Steer({ by }), { capturePointer: true })
      .on("pointerup", Hike.Steer({ by: 0 })).on("pointercancel", Hike.Steer({ by: 0 })).children(arrow[by])
  return h.div(
    h.section(
      h.svg.attrs({
        viewBox: "0 0 1000 480", role: "img",
        "aria-label": "A little hiker on a mountain trail with two steps and a brass bell"
      }).children(
        h.use.attr("href", "#mountain"), ...h.nodes(BellView), h.use.attr("href", "#ledges"), ...h.nodes(HikerView)
      ),
      h.div(
        h.span.attrs({ id: "note", role: "status" }).children(
          rings ? "Bell rung! Walk back to catch its return swing." : "Climb both steps and ring the bell."),
        h.b("Rings ", h.span.attr("id", "rings").children(String(rings)))
      )
    ),
    h.footer(h.p("Hold ← or → to walk"), hold("left", -1, "Walk left"), hold("right", 1, "Walk right"))
  )
}))

const WalkView = Browser.node(Walk, (h, { match }) => h.div(h.session(match, BellWalkView)))

const TrailView = Browser.node(Trail, h => h.main(
  h.header(h.h1("Bell Walk"), h.button.attr("id", "reset").on("click", Page.Restart).children("↻ Restart")),
  ...h.nodes(WalkView)
))

const play = Browser.run(TrailView, document.getElementById("game")!, {
  input: [Hike, Page], swallow: ["ArrowLeft", "ArrowRight"]
}).pipe(Effect.provide([
  Rapier2D.layer,
  Layer.provide(Input.layerBindings({ key: "constraints" }), KeyValueStore.layerMemory)
]))

const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
