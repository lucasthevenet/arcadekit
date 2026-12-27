/**
 * The inspector over a running page: a sorter that holds one courier session and dispatches parcels into it.
 *
 * The sorter is a node of the page, so its keys and its counts belong to the machine. The parcels live in a session,
 * which has the clock, the checkpoint and the recording the panel exports. Open the panel to walk the nodes, read the
 * ECS world of the session, scrub the window, and export a checkpoint or the recording.
 */
import { Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Node2D, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { CouriersGame, Dispatch, Packages } from "../couriers/couriers.ts"

/** One key per route. The page lists them. */
const Pad = Input.actions("Sorter", {
  Local: Input.button(),
  Express: Input.button(),
  Invalid: Input.button()
})
const PadKeys = Input.bind(Pad, { Local: [Input.key("Space")], Express: [Input.key("Enter")], Invalid: [Input.key("KeyX")] })

/** A longer course gives eight seconds to inspect a parcel on the local route. */
const distance = 480

const size = [600, 228] as const
const font = "bold 14px monospace"

/** One belt. The parcels on it are entities and no nodes, so it asks the session for them and draws them itself. */
class Belt extends Node.Service<Belt>()("Belt", {
  make: Effect.fnUntraced(function*({ route, parcel, y, color }: {
    readonly route: Session.MatchOf<typeof CouriersGame>
    readonly parcel: string
    readonly y: number
    readonly color: string
  }) {
    yield* Node2D.place({ x: 24, y })
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const rect = (key: string, x: number, y: number, width: number, height: number, fill: string) =>
        h.rect(key, { x, y, width, height, fill })
      const parcels = yield* route.predicted(({ course }) => Effect.map(course, course => course.rows(Packages)))
      return [
        h.text("name", { x: 0, y: -20, value: parcel.toUpperCase(), font, fill: color }),
        rect("belt", 0, -6, 552, 36, "#222f40"),
        rect("line", 514, -10, 4, 44, color),
        ...Array.from({ length: 16 }, (_, i) => rect("dash" + i, 12 + i * 32, 11, 15, 2, "#40536a")),
        ...Option.getOrElse(parcels, () => []).filter(({ cargo }) => cargo.parcel === parcel).flatMap(({ at, entity }) => {
          const key = "parcel-" + entity.index, x = 12 + at.x
          return [
            rect(key + "-shadow", x, 4, 31, 24, "#0d141c"),
            rect(key, x, 0, 31, 24, color),
            rect(key + "-tape", x + 12, 0, 7, 8, "#fff6da"),
            rect(key + "-label", x + 4, 15, 10, 4, "#1f3249")
          ]
        })
      ]
    }))
  })
}) {}

class Sorter extends Node.Service<Sorter>()("Sorter", {
  make: Effect.fnUntraced(function*() {
    const route = yield* Session.add("Route", CouriersGame, { props: { distance } })
    const sent = yield* Node.state(0), refused = yield* Node.state(0)
    const dispatch = (parcel: string, speed: number) => Seat.of(Seat.first).tell(new Dispatch({ parcel, speed }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Local), () =>
      Effect.andThen(sent.update(n => n + 1), dispatch("local", 1)))
    yield* Node.connect(Seat.anyone.pressed(Pad.Express), () =>
      Effect.andThen(sent.update(n => n + 1), dispatch("express", 2)))
    // The session refuses this one, and the Activity tab shows the InvalidSpeed it announces.
    yield* Node.connect(Seat.anyone.pressed(Pad.Invalid), () =>
      Effect.andThen(refused.update(n => n + 1), dispatch("overspeed", 14)))

    yield* Draw2D.Rect.add("Floor", { x: 0, y: 0, width: size[0], height: size[1], fill: "#121a25" })
    yield* Draw2D.Text.add("Title", { x: 24, y: 31, value: "PARCEL SORTER", font, fill: "#fafcff" })
    yield* Draw2D.Text.add("Score", {
      x: 444, y: 31, font, fill: "#72efc6",
      value: Effect.map(route.predicted(couriers => couriers.delivered), delivered =>
        "DELIVERED  " + String(Option.getOrElse(delivered, () => 0)).padStart(3, "0"))
    })
    yield* Belt.add("Local", { route, parcel: "local", y: 82, color: "#73c5ff" })
    yield* Belt.add("Express", { route, parcel: "express", y: 166, color: "#ffbd6d" })
    return { sent: sent.get, refused: refused.get }
  })
}) {}
const picture = Browser.surface(Sorter, { size, label: "Courier routes. Press space to dispatch a parcel." })

const SorterView = Browser.node(Sorter, Effect.fnUntraced(function*(h, sorter) {
  return h.main.children(
    h.header("ARCADEKIT / INSPECTOR"),
    h.h1("Couriers"),
    h.viewport(picture),
    h.ul.children(
      h.li(h.kbd("Space"), " Local"),
      h.li(h.kbd("Enter"), " Express"),
      h.li(h.kbd("X"), " Invalid speed")
    ),
    h.p.attrs({ id: "sent", role: "status" }).children(
      `${yield* sorter.sent} dispatched · ${yield* sorter.refused} refused`
    ),
    h.p(
      "Click the game to send parcels with the keyboard. Pause the inspector and open ",
      h.b("World"),
      " to find a parcel. Drag the timeline to trace its route, or open ",
      h.b("Activity"),
      " to see why a dispatch was refused."
    )
  )
}))

/** The page and the panel belong to one scope: interrupt the fiber and both go. */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(SorterView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Inspector.mount(handle, { open: true, maxTicks: 600 })
    yield* Browser.drive(handle, element)
  })).pipe(Effect.provide([
    Canvas.layer, Layer.provide(Input.layerStore({ key: "sorter" }), KeyValueStore.layerMemory)
  ]))
}
